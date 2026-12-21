import express from "express";
import { pool, initOrderDb } from "./db.js";
import {
  connectRabbitMQ,
  isRabbitReady,
  publishEvent,
  consumePaymentEvents,
  closeRabbitMQ,
} from "./messaging.js";
import { checkStock, reserveStock, releaseStock } from "./grpc/inventoryClient.js";
import { createLogger } from "../../../shared/logger/index.js";
import { AppError, errorHandler } from "../../../shared/errors/index.js";
import { registerService, deregisterService } from "../../../shared/discovery-client/index.js";
import { createMetrics } from "../../../shared/metrics/index.js";

const app = express();
const PORT = process.env.ORDER_PORT || 8004;
const logger = createLogger("order-service");
const { metricsMiddleware, metricsHandler } = createMetrics("order-service");

export const ALLOWED_TRANSITIONS = {
  PENDING: ["PAID", "CANCELLED"],
  PAID: ["SHIPPED", "CANCELLED"],
  SHIPPED: ["DELIVERED"],
  DELIVERED: [],
  CANCELLED: [],
};

export function validateOrderItems(items) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new AppError(400, "VALIDATION_ERROR", "Order must contain at least one item");
  }

  let totalAmount = 0;
  for (const item of items) {
    const qty = Number(item.quantity);
    const price = item.unitPrice === undefined || item.unitPrice === null ? NaN : Number(item.unitPrice);
    if (!item.productId || !Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price < 0) {
      throw new AppError(400, "INVALID_ITEM", "Each item needs productId, positive quantity, and non-negative unitPrice");
    }
    totalAmount += qty * price;
  }
  return Number(totalAmount.toFixed(2));
}

export function canTransitionStatus(currentStatus, nextStatus) {
  const allowed = ALLOWED_TRANSITIONS[currentStatus] || [];
  return allowed.includes(nextStatus);
}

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
    res.status(200).json({ status: "healthy", service: "order-service", db: "connected", broker: "connected" });
  } catch (err) {
    logger.error("Health check failed", { error: err.message });
    res.status(503).json({ status: "unhealthy", service: "order-service", error: err.message });
  }
});

// Create Order (Gateway se X-User-Id header aata hai)
app.post("/", async (req, res, next) => {
  try {
    const userId = req.headers["x-user-id"];
    if (!userId) throw new AppError(401, "UNAUTHORIZED", "Missing authenticated user header");
    const parsedUserId = parsePositiveInt(userId, "INVALID_USER_ID", "userId");

    const idempotencyKey = req.headers["idempotency-key"] || null;
    if (idempotencyKey) {
      const existing = await pool.query(
        "SELECT id, user_id, items, total_amount, status, created_at FROM orders WHERE idempotency_key = $1",
        [idempotencyKey]
      );
      if (existing.rows.length > 0) {
        return res.status(200).json({ order: existing.rows[0], idempotentReplay: true });
      }
    }

    const { items } = req.body;
    const totalAmount = validateOrderItems(items);
    const correlationId = req.headers["x-correlation-id"] || null;

    // Step 1: Check stock via Product Service gRPC (fallback mock when INVENTORY_GRPC_ENABLED=false)
    const stockCheck = await checkStock(items, logger);
    if (!stockCheck.available) {
      throw new AppError(409, "OUT_OF_STOCK", "One or more requested items are out of stock");
    }

    let order;
    try {
      const { rows } = await pool.query(
        `INSERT INTO orders (user_id, items, total_amount, status, idempotency_key)
         VALUES ($1, $2, $3, 'PENDING', $4)
         RETURNING id, user_id, items, total_amount, status, created_at`,
        [parsedUserId, JSON.stringify(items), totalAmount.toFixed(2), idempotencyKey]
      );
      order = rows[0];
    } catch (dbErr) {
      if (dbErr.code === "23505" && idempotencyKey) {
        const existing = await pool.query(
          "SELECT id, user_id, items, total_amount, status, created_at FROM orders WHERE idempotency_key = $1",
          [idempotencyKey]
        );
        if (existing.rows.length > 0) {
          return res.status(200).json({ order: existing.rows[0], idempotentReplay: true });
        }
      }
      throw dbErr;
    }

    // Step 2: Reserve stock via Product Service gRPC; rollback order if reservation fails
    const reservation = await reserveStock(order.id, items, logger);
    if (!reservation.success) {
      await pool.query("UPDATE orders SET status = 'CANCELLED', updated_at = NOW() WHERE id = $1", [order.id]);
      throw new AppError(409, "STOCK_RESERVATION_FAILED", reservation.message || "Could not reserve stock");
    }

    publishEvent(
      "order.created",
      {
        orderId: order.id,
        userId: order.user_id,
        totalAmount: Number(order.total_amount),
        currency: "INR",
        items: order.items,
      },
      correlationId
    );

    logger.info("Order created", { orderId: order.id, userId: order.user_id, correlationId });
    res.status(201).json({ order, idempotentReplay: false });
  } catch (err) {
    next(err);
  }
});

// Get Logged-in User's Orders
app.get("/", async (req, res, next) => {
  try {
    const userId = req.headers["x-user-id"];
    if (!userId) throw new AppError(401, "UNAUTHORIZED", "Missing authenticated user header");
    const parsedUserId = parsePositiveInt(userId, "INVALID_USER_ID", "userId");

    const { rows } = await pool.query(
      "SELECT id, user_id, items, total_amount, status, created_at, updated_at FROM orders WHERE user_id = $1 ORDER BY created_at DESC",
      [parsedUserId]
    );
    res.status(200).json({ orders: rows });
  } catch (err) {
    next(err);
  }
});

// Get Single Order by ID
app.get("/:id", async (req, res, next) => {
  try {
    const userId = req.headers["x-user-id"];
    if (!userId) throw new AppError(401, "UNAUTHORIZED", "Missing authenticated user header");
    const parsedUserId = parsePositiveInt(userId, "INVALID_USER_ID", "userId");
    const orderId = parsePositiveInt(req.params.id, "INVALID_ORDER_ID", "orderId");

    const { rows } = await pool.query(
      "SELECT id, user_id, items, total_amount, status, created_at, updated_at FROM orders WHERE id = $1 AND user_id = $2",
      [orderId, parsedUserId]
    );
    if (rows.length === 0) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
    res.status(200).json({ order: rows[0] });
  } catch (err) {
    next(err);
  }
});

// Update Order Lifecycle Status (Admin: PAID -> SHIPPED -> DELIVERED / CANCELLED)
app.patch("/:id/status", async (req, res, next) => {
  try {
    const userRole = String(req.headers["x-user-role"] || "").toUpperCase();
    if (userRole !== "ADMIN") {
      throw new AppError(403, "FORBIDDEN", "Only ADMIN users can update order status");
    }

    const orderId = parsePositiveInt(req.params.id, "INVALID_ORDER_ID", "orderId");
    const nextStatus = String(req.body?.status || "").toUpperCase();
    if (!nextStatus || !(nextStatus in ALLOWED_TRANSITIONS)) {
      throw new AppError(400, "INVALID_STATUS", "Invalid target order status");
    }

    const current = await pool.query("SELECT id, user_id, items, status FROM orders WHERE id = $1", [orderId]);
    if (current.rows.length === 0) {
      throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
    }

    const existingOrder = current.rows[0];
    if (!canTransitionStatus(existingOrder.status, nextStatus)) {
      throw new AppError(
        409,
        "INVALID_STATE_TRANSITION",
        `Cannot transition order from ${existingOrder.status} to ${nextStatus}`
      );
    }

    const { rows } = await pool.query(
      "UPDATE orders SET status = $1, updated_at = NOW() WHERE id = $2 RETURNING id, user_id, items, total_amount, status, created_at, updated_at",
      [nextStatus, orderId]
    );
    const updatedOrder = rows[0];
    const correlationId = req.headers["x-correlation-id"] || null;

    if (nextStatus === "SHIPPED") {
      publishEvent(
        "order.shipped",
        {
          orderId: updatedOrder.id,
          userId: updatedOrder.user_id,
          status: updatedOrder.status,
        },
        correlationId
      );
    } else if (nextStatus === "CANCELLED") {
      await releaseStock(updatedOrder.id, existingOrder.items, logger).catch((err) => {
        logger.error("Failed to release stock on manual cancel", { orderId, error: err.message });
      });
    }

    logger.info("Order status updated", { orderId, from: existingOrder.status, to: nextStatus, correlationId });
    res.status(200).json({ order: updatedOrder });
  } catch (err) {
    next(err);
  }
});

app.use(errorHandler);

export { app };

async function start() {
  try {
    await initOrderDb();
    await connectRabbitMQ(logger);

    // Saga Status Updater: payment events sun kar order status update + idempotent stock release
    await consumePaymentEvents(async (routingKey, event) => {
      const newStatus = routingKey === "payment.succeeded" ? "PAID" : "CANCELLED";
      const orderId = event.data.orderId;
      const { rows } = await pool.query(
        "UPDATE orders SET status = $1, updated_at = NOW() WHERE id = $2 AND status = 'PENDING' RETURNING id, items",
        [newStatus, orderId]
      );

      // If payment.failed already carries items, product-service's RabbitMQ consumer releases them;
      // invoke gRPC releaseStock only when payment.failed omitted items (prevents double release).
      const hasEventItems = Array.isArray(event.data.items) && event.data.items.length > 0;
      if (routingKey === "payment.failed" && rows.length > 0 && !hasEventItems) {
        await releaseStock(orderId, rows[0].items, logger).catch((err) => {
          logger.error("Saga compensating stock release failed", { orderId, error: err.message });
        });
      }

      logger.info("Order status updated via Saga event", {
        orderId,
        newStatus,
        routingKey,
        updated: rows.length > 0,
        correlationId: event.correlationId,
      });
    }, logger);

    const server = app.listen(PORT, async () => {
      logger.info(`Order service listening on port ${PORT}`);
      const serviceId = await registerService({
        name: "order-service",
        port: PORT,
        logger,
      });

      const shutdown = () => {
        logger.info("Shutting down order-service...");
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
    logger.error("Failed to start order-service", { error: err.message });
    process.exit(1);
  }
}

if (process.env.NODE_ENV !== "test") {
  start();
}
