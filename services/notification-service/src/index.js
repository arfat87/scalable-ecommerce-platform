import express from "express";
import amqp from "amqplib";
import { createLogger } from "../../../shared/logger/index.js";
import { registerService, deregisterService } from "../../../shared/discovery-client/index.js";
import { createMetrics } from "../../../shared/metrics/index.js";
import { buildNotificationMessage } from "./templates/emailTemplates.js";

const app = express();
const PORT = process.env.NOTIFICATION_PORT || 8006;
const EXCHANGE = "ecom.events";
const DLX = "ecom.dlx";
const MAIN_QUEUE = "notification_queue";
const DLQ = "notification_dlq";
const MAX_RETRIES = Number(process.env.NOTIFICATION_MAX_RETRIES || 3);
const logger = createLogger("notification-service");
const { metricsMiddleware, metricsHandler } = createMetrics("notification-service");

let connection = null;
let channel = null;
let isShuttingDown = false;

function scheduleReconnect() {
  if (isShuttingDown) return;
  setTimeout(async () => {
    try {
      await startConsumer(10);
    } catch (err) {
      logger.error("RabbitMQ reconnect failed in notification-service", { error: err.message });
    }
  }, 5000);
}

async function startConsumer(retries = 10) {
  const url = process.env.RABBITMQ_URL || "amqp://guest:guest@rabbitmq:5672";
  for (let i = 1; i <= retries; i++) {
    try {
      connection = await amqp.connect(url);
      connection.on("error", (err) => {
        logger.error("RabbitMQ connection error", { error: err.message });
      });
      connection.on("close", () => {
        logger.warn("RabbitMQ connection closed");
        channel = null;
        connection = null;
        scheduleReconnect();
      });

      channel = await connection.createChannel();
      channel.on("error", (err) => {
        logger.error("RabbitMQ channel error", { error: err.message });
      });
      channel.on("close", () => {
        channel = null;
      });

      // Main exchange + Dead Letter Exchange (DLX)
      await channel.assertExchange(EXCHANGE, "topic", { durable: true });
      await channel.assertExchange(DLX, "fanout", { durable: true });

      await channel.assertQueue(DLQ, { durable: true });
      await channel.bindQueue(DLQ, DLX, "");

      await channel.assertQueue(MAIN_QUEUE, {
        durable: true,
        arguments: { "x-dead-letter-exchange": DLX },
      });

      await channel.bindQueue(MAIN_QUEUE, EXCHANGE, "order.created");
      await channel.bindQueue(MAIN_QUEUE, EXCHANGE, "order.shipped");
      await channel.bindQueue(MAIN_QUEUE, EXCHANGE, "payment.succeeded");
      await channel.bindQueue(MAIN_QUEUE, EXCHANGE, "payment.failed");

      channel.consume(MAIN_QUEUE, async (msg) => {
        if (!msg) return;
        const routingKey = msg.fields.routingKey;
        try {
          const event = JSON.parse(msg.content.toString());
          const rendered = buildNotificationMessage(routingKey, event);

          if (rendered) {
            logger[rendered.level](`[EMAIL SENT] ${rendered.subject}`, {
              body: rendered.body,
              ...rendered.meta,
            });
          } else {
            logger.warn("Received unhandled event routingKey", { routingKey });
          }

          channel.ack(msg);
        } catch (err) {
          const retryCount = Number(msg.properties?.headers?.["x-retry-count"] || 0);
          if (retryCount < MAX_RETRIES) {
            logger.warn("Retrying notification event", {
              routingKey,
              attempt: retryCount + 1,
              maxRetries: MAX_RETRIES,
              error: err.message,
            });
            channel.publish(EXCHANGE, routingKey, msg.content, {
              persistent: true,
              headers: { ...(msg.properties?.headers || {}), "x-retry-count": retryCount + 1 },
            });
            channel.ack(msg);
          } else {
            logger.error("Max retries reached; sending message to DLQ", {
              routingKey,
              retryCount,
              error: err.message,
            });
            channel.nack(msg, false, false);
          }
        }
      });

      logger.info("Notification worker listening on RabbitMQ");
      return;
    } catch (err) {
      logger.warn(`RabbitMQ connection attempt ${i} failed, retrying...`, { error: err.message });
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  throw new Error("Could not connect to RabbitMQ");
}

app.use(metricsMiddleware);

app.get("/metrics", metricsHandler);

app.get("/health", (_req, res) => {
  if (!channel) {
    return res.status(503).json({ status: "unhealthy", service: "notification-service", broker: "disconnected" });
  }
  res.status(200).json({ status: "healthy", service: "notification-service", broker: "connected" });
});

export { app };

async function start() {
  try {
    await startConsumer();
    const server = app.listen(PORT, async () => {
      logger.info(`Notification service listening on port ${PORT}`);
      const serviceId = await registerService({
        name: "notification-service",
        port: PORT,
        logger,
      });

      const shutdown = () => {
        isShuttingDown = true;
        logger.info("Shutting down notification-service...");
        server.close(async () => {
          await deregisterService(serviceId, logger);
          if (channel) await channel.close().catch(() => {});
          if (connection) await connection.close().catch(() => {});
          process.exit(0);
        });
      };

      process.on("SIGTERM", shutdown);
      process.on("SIGINT", shutdown);
    });
  } catch (err) {
    logger.error("Failed to start notification-service", { error: err.message });
    process.exit(1);
  }
}

if (process.env.NODE_ENV !== "test") {
  start();
}
