import express from "express";
import { pool, initPaymentDb } from "./db.js";
import { connectRabbitMQ, isRabbitReady, publishEvent, closeRabbitMQ } from "./messaging.js";
import { processSandboxCharge, verifyWebhookSignature } from "./gateways/sandboxGateway.js";
import { createLogger } from "../../../shared/logger/index.js";
import { AppError, errorHandler } from "../../../shared/errors/index.js";
import { registerService, deregisterService } from "../../../shared/discovery-client/index.js";
import { createMetrics } from "../../../shared/metrics/index.js";

const app = express();
const PORT = process.env.PAYMENT_PORT || 8005;
const WEBHOOK_SECRET = process.env.PAYMENT_WEBHOOK_SECRET || "dev_webhook_secret";
const logger = createLogger("payment-service");
const { metricsMiddleware, metricsHandler } = createMetrics("payment-service");

function parsePositiveInt(value, errorCode, label) {
  const num = Number(value);
  if (!Number.isInteger(num) || num <= 0) {
    throw new AppError(400, errorCode, `Valid positive integer ${label} is required`);
  }
  return num;
}

app.use(express.json());
app.use(metricsMiddleware);

app.get("/metrics", metricsHandler);

app.get("/health", async (_req, res) => {
  try {
    await pool.query("SELECT 1");
    if (!isRabbitReady()) throw new Error("RabbitMQ disconnected");
    res.status(200).json({ status: "healthy", service: "payment-service", db: "connected", broker: "connected" });
  } catch (err) {
    logger.error("Health check failed", { error: err.message });
    res.status(503).json({ status: "unhealthy", service: "payment-service", error: err.message });
  }
});

// Process Payment (Requires Idempotency-Key header)
app.post("/pay", async (req, res, next) => {
  try {
    const userId = req.headers["x-user-id"];
    if (!userId) throw new AppError(401, "UNAUTHORIZED", "Missing authenticated user header");
    const parsedUserId = parsePositiveInt(userId, "INVALID_USER_ID", "userId");

    const idempotencyKey = req.headers["idempotency-key"];
    if (!idempotencyKey) {
      throw new AppError(400, "MISSING_IDEMPOTENCY_KEY", "Idempotency-Key header is required");
    }

    const { orderId, amount, items = [], simulateFailure = false } = req.body;
    const parsedOrderId = parsePositiveInt(orderId, "INVALID_ORDER_ID", "orderId");
    const numericAmount = Number(amount);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      throw new AppError(400, "VALIDATION_ERROR", "Valid orderId and positive amount are required");
    }

    // 1. Check Idempotency
    const existing = await pool.query(
      "SELECT id, order_id, user_id, amount, status, provider_ref, created_at FROM payments WHERE idempotency_key = $1",
      [idempotencyKey]
    );
    if (existing.rows.length > 0) {
      return res.status(200).json({ payment: existing.rows[0], idempotentReplay: true });
    }

    // 2. Sandbox Payment Processing
    const charge = processSandboxCharge({ amount: numericAmount, simulateFailure });

    let payment;
    try {
      const { rows } = await pool.query(
        `INSERT INTO payments (order_id, user_id, amount, status, idempotency_key, provider_ref)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, order_id, user_id, amount, status, provider_ref, created_at`,
        [parsedOrderId, parsedUserId, charge.amount, charge.status, idempotencyKey, charge.providerRef]
      );
      payment = rows[0];
    } catch (dbErr) {
      // Handle concurrent duplicate Idempotency-Key gracefully
      if (dbErr.code === "23505") {
        const retryExisting = await pool.query(
          "SELECT id, order_id, user_id, amount, status, provider_ref, created_at FROM payments WHERE idempotency_key = $1",
          [idempotencyKey]
        );
        if (retryExisting.rows.length > 0) {
          return res.status(200).json({ payment: retryExisting.rows[0], idempotentReplay: true });
        }
      }
      throw dbErr;
    }

    const correlationId = req.headers["x-correlation-id"] || null;

    // 3. Publish Async Event to RabbitMQ (aligned with contracts/events/event-schemas.json)
    if (charge.status === "SUCCEEDED") {
      publishEvent(
        "payment.succeeded",
        {
          paymentId: payment.id,
          orderId: payment.order_id,
          userId: payment.user_id,
          amount: Number(payment.amount),
        },
        correlationId
      );
    } else {
      publishEvent(
        "payment.failed",
        {
          paymentId: payment.id,
          orderId: payment.order_id,
          userId: payment.user_id,
          reason: charge.reason,
          items: Array.isArray(items) ? items : [],
        },
        correlationId
      );
    }

    logger.info("Payment processed", { paymentId: payment.id, orderId: payment.order_id, status: charge.status, correlationId });
    res.status(charge.status === "SUCCEEDED" ? 201 : 402).json({ payment, idempotentReplay: false });
  } catch (err) {
    next(err);
  }
});

// Sandbox Provider Webhook (HMAC-SHA256 verified)
app.post("/webhook", async (req, res, next) => {
  try {
    const signature = req.headers["x-webhook-signature"];
    const rawPayload = JSON.stringify(req.body || {});
    if (!verifyWebhookSignature(rawPayload, signature, WEBHOOK_SECRET)) {
      throw new AppError(401, "INVALID_WEBHOOK_SIGNATURE", "Webhook signature verification failed");
    }

    const { providerRef, status } = req.body;
    if (!providerRef || !["SUCCEEDED", "FAILED"].includes(status)) {
      throw new AppError(400, "INVALID_WEBHOOK_PAYLOAD", "providerRef and valid status are required");
    }

    const { rows } = await pool.query(
      "UPDATE payments SET status = $1 WHERE provider_ref = $2 RETURNING id, order_id, user_id, amount, status, provider_ref",
      [status, providerRef]
    );
    if (rows.length === 0) {
      throw new AppError(404, "PAYMENT_NOT_FOUND", "Payment not found for providerRef");
    }

    logger.info("Payment webhook processed", { providerRef, status });
    res.status(200).json({ received: true, payment: rows[0] });
  } catch (err) {
    next(err);
  }
});

// Get Payment Status by Order ID
app.get("/:orderId", async (req, res, next) => {
  try {
    const userId = req.headers["x-user-id"];
    if (!userId) throw new AppError(401, "UNAUTHORIZED", "Missing authenticated user header");
    const parsedUserId = parsePositiveInt(userId, "INVALID_USER_ID", "userId");
    const parsedOrderId = parsePositiveInt(req.params.orderId, "INVALID_ORDER_ID", "orderId");

    const { rows } = await pool.query(
      "SELECT id, order_id, amount, status, provider_ref, created_at FROM payments WHERE order_id = $1 AND user_id = $2 ORDER BY created_at DESC",
      [parsedOrderId, parsedUserId]
    );
    res.status(200).json({ payments: rows });
  } catch (err) {
    next(err);
  }
});

app.use(errorHandler);

export { app };

async function start() {
  try {
    await initPaymentDb();
    await connectRabbitMQ(logger);

    const server = app.listen(PORT, async () => {
      logger.info(`Payment service listening on port ${PORT}`);
      const serviceId = await registerService({
        name: "payment-service",
        port: PORT,
        logger,
      });

      const shutdown = () => {
        logger.info("Shutting down payment-service...");
        server.close(async () => {
          await deregisterService(serviceId, logger);
          await closeRabbitMQ();
          await pool.end();
          process.exit(0);
        });
      };

      process.on("SIGTERM", shutdown);
      process.on("SIGINT", shutdown);
    });
  } catch (err) {
    logger.error("Failed to start payment-service", { error: err.message });
    process.exit(1);
  }
}

if (process.env.NODE_ENV !== "test") {
  start();
}
