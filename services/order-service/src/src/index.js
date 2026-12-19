import express from "express";
import { pool, initOrderDb } from "./db.js";
import {
  connectRabbitMQ,
  isRabbitReady,
  publishEvent,
  consumePaymentEvents,
  closeRabbitMQ,
} from "./messaging.js";
import { createLogger } from "../../../shared/logger/index.js";
import { AppError, errorHandler } from "../../../shared/errors/index.js";

const app = express();
const PORT = process.env.ORDER_PORT || 8004;
const logger = createLogger("order-service");

app.use(express.json());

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

    const { items } = req.body;
    if (!Array.isArray(items) || items.length === 0) {
      throw new AppError(400, "VALIDATION_ERROR", "Order must contain at least one item");
    }

    let totalAmount = 0;
    for (const item of items) {
      if (!item.productId || !item.quantity || item.quantity <= 0 || !item.unitPrice || item.unitPrice < 0) {
        throw new AppError(400, "INVALID_ITEM", "Each item needs productId, positive quantity, and unitPrice");
      }
      totalAmount += Number(item.quantity) * Number(item.unitPrice);
    }

    const { rows } = await pool.query(
      `INSERT INTO orders (user_id, items, total_amount, status)
       VALUES ($1, $2, $3, 'PENDING')
       RETURNING id, user_id, items, total_amount, status, created_at`,
      [Number(userId), JSON.stringify(items), totalAmount.toFixed(2)]
    );

    const order = rows[0];
    const correlationId = req.headers["x-correlation-id"] || null;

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
    res.status(201).json({ order });
  } catch (err) {
    next(err);
  }
});

// Get Logged-in User's Orders
app.get("/", async (req, res, next) => {
  try {
    const userId = req.headers["x-user-id"];
    if (!userId) throw new AppError(401, "UNAUTHORIZED", "Missing authenticated user header");

    const { rows } = await pool.query(
      "SELECT id, user_id, items, total_amount, status, created_at, updated_at FROM orders WHERE user_id = $1 ORDER BY created_at DESC",
      [Number(userId)]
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

    const { rows } = await pool.query(
      "SELECT id, user_id, items, total_amount, status, created_at, updated_at FROM orders WHERE id = $1 AND user_id = $2",
      [Number(req.params.id), Number(userId)]
    );
    if (rows.length === 0) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
    res.status(200).json({ order: rows[0] });
  } catch (err) {
    next(err);
  }
});

app.use(errorHandler);

async function start() {
  try {
    await initOrderDb();
    await connectRabbitMQ(logger);

    // Saga Status Updater: payment events sun kar order status update karega
    await consumePaymentEvents(async (routingKey, event) => {
      const newStatus = routingKey === "payment.succeeded" ? "PAID" : "CANCELLED";
      const orderId = event.data.orderId;
      await pool.query("UPDATE orders SET status = $1, updated_at = NOW() WHERE id = $2", [newStatus, orderId]);
      logger.info("Order status updated via Saga event", {
        orderId,
        newStatus,
        routingKey,
        correlationId: event.correlationId,
      });
    }, logger);

    const server = app.listen(PORT, () => {
      logger.info(`Order service listening on port ${PORT}`);
    });

    const shutdown = () => {
      logger.info("Shutting down order-service...");
      server.close(async () => {
        await closeRabbitMQ();
        await pool.end();
        process.exit(0);
      });
    };

    process.on("SIGTERM", shutdown);
    process.on("SIGINT", shutdown);
  } catch (err) {
    logger.error("Failed to start order-service", { error: err.message });
    process.exit(1);
  }
}

start();
