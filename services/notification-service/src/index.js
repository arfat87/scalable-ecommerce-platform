import express from "express";
import amqp from "amqplib";
import { createLogger } from "../../../shared/logger/index.js";

const app = express();
const PORT = process.env.NOTIFICATION_PORT || 8006;
const EXCHANGE = "ecom.events";
const DLX = "ecom.dlx";
const MAIN_QUEUE = "notification_queue";
const DLQ = "notification_dlq";
const logger = createLogger("notification-service");

let connection = null;
let channel = null;

async function startConsumer(retries = 10) {
  const url = process.env.RABBITMQ_URL || "amqp://guest:guest@rabbitmq:5672";
  for (let i = 1; i <= retries; i++) {
    try {
      connection = await amqp.connect(url);
      channel = await connection.createChannel();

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
      await channel.bindQueue(MAIN_QUEUE, EXCHANGE, "payment.succeeded");
      await channel.bindQueue(MAIN_QUEUE, EXCHANGE, "payment.failed");

      channel.consume(MAIN_QUEUE, async (msg) => {
        if (!msg) return;
        try {
          const routingKey = msg.fields.routingKey;
          const event = JSON.parse(msg.content.toString());

          if (routingKey === "order.created") {
            logger.info("[EMAIL SENT] Order confirmation queued", {
              orderId: event.data.orderId,
              userId: event.data.userId,
              totalAmount: event.data.totalAmount,
              correlationId: event.correlationId,
            });
          } else if (routingKey === "payment.succeeded") {
            logger.info("[EMAIL SENT] Payment receipt sent to customer", {
              orderId: event.data.orderId,
              paymentId: event.data.paymentId,
              amount: event.data.amount,
              correlationId: event.correlationId,
            });
          } else if (routingKey === "payment.failed") {
            logger.warn("[EMAIL SENT] Payment failed alert sent to customer", {
              orderId: event.data.orderId,
              reason: event.data.reason,
              correlationId: event.correlationId,
            });
          }

          channel.ack(msg);
        } catch (err) {
          logger.error("Message sent to DLQ due to processing error", { error: err.message });
          channel.nack(msg, false, false);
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

app.get("/health", (_req, res) => {
  if (!channel) {
    return res.status(503).json({ status: "unhealthy", service: "notification-service", broker: "disconnected" });
  }
  res.status(200).json({ status: "healthy", service: "notification-service", broker: "connected" });
});

async function start() {
  try {
    await startConsumer();
    const server = app.listen(PORT, () => {
      logger.info(`Notification service listening on port ${PORT}`);
    });

    const shutdown = () => {
      logger.info("Shutting down notification-service...");
      server.close(async () => {
        if (channel) await channel.close();
        if (connection) await connection.close();
        process.exit(0);
      });
    };

    process.on("SIGTERM", shutdown);
    process.on("SIGINT", shutdown);
  } catch (err) {
    logger.error("Failed to start notification-service", { error: err.message });
    process.exit(1);
  }
}

start();
