import amqplib from "amqplib";
import { releaseStockItems } from "./grpc/inventory.server.js";
import { createLogger } from "../../../shared/logger/index.js";

const EXCHANGE_NAME = "ecom.events";
const QUEUE_NAME = "product.payment.failed";
const ROUTING_KEY = "payment.failed";
const RETRY_DELAY_MS = 5000;

export function startMessaging({
  url = process.env.RABBITMQ_URL || "amqp://guest:guest@rabbitmq:5672",
  logger = createLogger("product-service"),
  releaseStockFn = releaseStockItems,
} = {}) {
  let connection = null;
  let channel = null;
  let reconnectTimer = null;
  let closing = false;

  async function connect() {
    if (closing) return;
    try {
      connection = await amqplib.connect(url);
      connection.on("error", (err) => {
        logger.warn("RabbitMQ connection error", { error: err.message });
      });
      connection.on("close", () => {
        connection = null;
        channel = null;
        if (!closing) {
          logger.warn("RabbitMQ connection closed; scheduling reconnect");
          scheduleReconnect();
        }
      });

      channel = await connection.createChannel();
      await channel.assertExchange(EXCHANGE_NAME, "topic", { durable: true });
      await channel.assertQueue(QUEUE_NAME, { durable: true });
      await channel.bindQueue(QUEUE_NAME, EXCHANGE_NAME, ROUTING_KEY);

      await channel.consume(QUEUE_NAME, async (msg) => {
        if (!msg) return;
        try {
          const event = JSON.parse(msg.content.toString());
          const items = event?.data?.items;
          if (Array.isArray(items) && items.length > 0) {
            await releaseStockFn(items);
            logger.info("Released stock from payment.failed event", {
              orderId: event?.data?.orderId || null,
              correlationId: event?.correlationId || null,
              itemCount: items.length,
            });
          }
          channel.ack(msg);
        } catch (err) {
          logger.error("Failed to process payment.failed message", { error: err.message });
          channel.nack(msg, false, false);
        }
      });

      logger.info("RabbitMQ consumer connected", {
        exchange: EXCHANGE_NAME,
        queue: QUEUE_NAME,
        routingKey: ROUTING_KEY,
      });
    } catch (err) {
      logger.warn("RabbitMQ unavailable; will retry in background", { error: err.message });
      scheduleReconnect();
    }
  }

  function scheduleReconnect() {
    if (closing || reconnectTimer) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, RETRY_DELAY_MS);
    reconnectTimer.unref?.();
  }

  // Fire-and-forget connection so RabbitMQ outage never blocks or crashes startup
  connect();

  return {
    async close() {
      closing = true;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      try {
        if (channel) await channel.close();
      } catch {
        // ignore close errors during shutdown
      }
      try {
        if (connection) await connection.close();
      } catch {
        // ignore close errors during shutdown
      }
      channel = null;
      connection = null;
    },
  };
}
