import amqp from "amqplib";

export const EXCHANGE_NAME = "ecom.events";
export const PAYMENT_SUCCEEDED_KEY = "payment.succeeded";
export const CART_QUEUE_NAME = "cart.payment.succeeded";

export async function handlePaymentSucceededEvent(event, { redis, logger }) {
  const userId = event?.data?.userId;
  if (userId === undefined || userId === null || String(userId).trim() === "") {
    logger?.warn("Ignoring payment.succeeded event without userId", {
      eventId: event?.eventId || null,
      correlationId: event?.correlationId || null,
    });
    return false;
  }

  const cartKey = `cart:user:${String(userId).trim()}`;
  await redis.del(cartKey);
  logger?.info("Cleared user cart after payment.succeeded", {
    userId: String(userId).trim(),
    cartKey,
    orderId: event?.data?.orderId || null,
    correlationId: event?.correlationId || null,
  });
  return true;
}

export function createMessaging({
  redis,
  logger,
  amqpUrl = process.env.RABBITMQ_URL || "amqp://guest:guest@rabbitmq:5672",
  amqpLib = amqp,
  initialDelayMs = 2000,
  maxDelayMs = 30000,
}) {
  let connection = null;
  let channel = null;
  let reconnectTimer = null;
  let shuttingDown = false;
  let attempt = 0;

  function scheduleReconnect() {
    if (shuttingDown || reconnectTimer) return;
    attempt += 1;
    const delay = Math.min(initialDelayMs * 2 ** (attempt - 1), maxDelayMs);
    logger?.warn("Scheduling RabbitMQ reconnect", { attempt, delayMs: delay });
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, delay);
    reconnectTimer.unref?.();
  }

  async function connect() {
    if (shuttingDown) return;

    try {
      connection = await amqpLib.connect(amqpUrl);
      connection.on("error", (err) => {
        logger?.error("RabbitMQ connection error", { error: err.message });
      });
      connection.on("close", () => {
        channel = null;
        connection = null;
        if (!shuttingDown) {
          logger?.warn("RabbitMQ connection closed unexpectedly");
          scheduleReconnect();
        }
      });

      channel = await connection.createChannel();
      await channel.assertExchange(EXCHANGE_NAME, "topic", { durable: true });
      await channel.assertQueue(CART_QUEUE_NAME, { durable: true });
      await channel.bindQueue(CART_QUEUE_NAME, EXCHANGE_NAME, PAYMENT_SUCCEEDED_KEY);

      await channel.consume(CART_QUEUE_NAME, async (msg) => {
        if (!msg) return;

        let event;
        try {
          event = JSON.parse(msg.content.toString("utf8"));
        } catch (err) {
          logger?.error("Failed to parse payment.succeeded message", { error: err.message });
          channel.nack(msg, false, false);
          return;
        }

        try {
          await handlePaymentSucceededEvent(event, { redis, logger });
          channel.ack(msg);
        } catch (err) {
          logger?.error("Failed to clear cart on payment.succeeded", {
            error: err.message,
            correlationId: event?.correlationId || null,
          });
          channel.nack(msg, false, true);
        }
      });

      attempt = 0;
      logger?.info("Connected to RabbitMQ and listening for payment.succeeded", {
        exchange: EXCHANGE_NAME,
        queue: CART_QUEUE_NAME,
      });
    } catch (err) {
      logger?.warn("RabbitMQ unavailable, will retry with backoff", { error: err.message });
      channel = null;
      connection = null;
      scheduleReconnect();
    }
  }

  async function start() {
    shuttingDown = false;
    await connect();
  }

  async function close() {
    shuttingDown = true;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    try {
      if (channel) {
        await channel.close();
      }
    } catch (err) {
      logger?.warn("Error closing RabbitMQ channel", { error: err.message });
    } finally {
      channel = null;
    }
    try {
      if (connection) {
        await connection.close();
      }
    } catch (err) {
      logger?.warn("Error closing RabbitMQ connection", { error: err.message });
    } finally {
      connection = null;
    }
  }

  return {
    start,
    close,
    isConnected: () => Boolean(channel),
  };
}
