import express from "express";
import amqp from "amqplib";
import crypto from "node:crypto";
import { pool, initPaymentDb } from "./db.js";
import { createLogger } from "../../../shared/logger/index.js";
import { AppError, errorHandler } from "../../../shared/errors/index.js";

const app = express();
const PORT = process.env.PAYMENT_PORT || 8005;
const EXCHANGE = "ecom.events";
const logger = createLogger("payment-service");

let connection = null;
let channel = null;

async function connectRabbitMQ(retries = 10) {
  const url = process.env.RABBITMQ_URL || "amqp://guest:guest@rabbitmq:5672";
  for (let i = 1; i <= retries; i++) {
    try {
      connection = await amqp.connect(url);
      channel = await connection.createChannel();
      await channel.assertExchange(EXCHANGE, "topic", { durable: true });
      logger.info("Connected to RabbitMQ");
      return;
    } catch (err) {
      logger.warn(`RabbitMQ connection attempt ${i} failed, retrying...`, { error: err.message });
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  throw new Error("Could not connect to RabbitMQ");
}

function publishEvent(routingKey, data, correlationId = null) {
  const payload = {
    eventId: crypto.randomUUID(),
    correlationId,
    timestamp: new Date().toISOString(),
    data,
  };
  channel.publish(EXCHANGE, routingKey, Buffer.from(JSON.stringify(payload)), { persistent: true });
}

app.use(express.json());

app.get("/health", async (_req, res) => {
  try {
    await pool.query("SELECT 1");
    if (!channel) throw new Error("RabbitMQ disconnected");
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

    const idempotencyKey = req.headers["idempotency-key"];
    if (!idempotencyKey) {
      throw new AppError(400, "MISSING_IDEMPOTENCY_KEY", "Idempotency-Key header is required");
    }

    const { orderId, amount, simulateFailure = false } = req.body;
    if (!orderId || !amount || Number(amount) <= 0) {
      throw new AppError(400, "VALIDATION_ERROR", "Valid orderId and positive amount are required");
    }

    // 1. Check Idempotency: agar same key pehle process ho chuki hai, toh duplicate charge mat karo
    const existing = await pool.query(
      "SELECT id, order_id, user_id, amount, status, provider_ref, created_at FROM payments WHERE idempotency_key = $1",
      [idempotencyKey]
    );
    if (existing.rows.length > 0) {
      return res.status(200).json({ payment: existing.rows[0], idempotentReplay: true });
    }

    // 2. Sandbox Payment Processing (aage yahin Stripe/Razorpay SDK call hoga)
    const status = simulateFailure ? "FAILED" : "SUCCEEDED";
    const providerRef = `sandbox_pay_${crypto.randomBytes(6).toString("hex")}`;

    const { rows } = await pool.query(
      `INSERT INTO payments (order_id, user_id, amount, status, idempotency_key, provider_ref)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, order_id, user_id, amount, status, provider_ref, created_at`,
      [Number(orderId), Number(userId), Number(amount).toFixed(2), status, idempotencyKey, providerRef]
    );

    const payment = rows[0];
    const correlationId = req.headers["x-correlation-id"] || null;

    // 3. Publish Async Event to RabbitMQ
    if (status === "SUCCEEDED") {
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
          reason: "Sandbox payment declined",
        },
        correlationId
      );
    }

    logger.info("Payment processed", { paymentId: payment.id, orderId: payment.order_id, status, correlationId });
    res.status(status === "SUCCEEDED" ? 201 : 402).json({ payment, idempotentReplay: false });
  } catch (err) {
    next(err);
  }
});

// Get Payment Status by Order ID
app.get("/:orderId", async (req, res, next) => {
  try {
    const userId = req.headers["x-user-id"];
    if (!userId) throw new AppError(401, "UNAUTHORIZED", "Missing authenticated user header");

    const { rows } = await pool.query(
      "SELECT id, order_id, amount, status, provider_ref, created_at FROM payments WHERE order_id = $1 AND user_id = $2 ORDER BY created_at DESC",
      [Number(req.params.orderId), Number(userId)]
    );
    res.status(200).json({ payments: rows });
  } catch (err) {
    next(err);
  }
});

app.use(errorHandler);

async function start() {
  try {
    await initPaymentDb();
    await connectRabbitMQ();

    const server = app.listen(PORT, () => {
      logger.info(`Payment service listening on port ${PORT}`);
    });

    const shutdown = () => {
      logger.info("Shutting down payment-service...");
      server.close(async () => {
        if (channel) await channel.close();
        if (connection) await connection.close();
        await pool.end();
        process.exit(0);
      });
    };

    process.on("SIGTERM", shutdown);
    process.on("SIGINT", shutdown);
  } catch (err) {
    logger.error("Failed to start payment-service", { error: err.message });
    process.exit(1);
  }
}

start();
