import amqp from "amqplib";
import crypto from "node:crypto";

const EXCHANGE = "ecom.events";
let connection = null;
let channel = null;
let isShuttingDown = false;
let lastConsumerCallback = null;
let lastLogger = console;

function scheduleReconnect() {
  if (isShuttingDown) return;
  setTimeout(async () => {
    try {
      await connectRabbitMQ(lastLogger, 10);
      if (lastConsumerCallback) {
        await consumePaymentEvents(lastConsumerCallback, lastLogger);
      }
    } catch (err) {
      lastLogger.error("RabbitMQ reconnect failed in order-service", { error: err.message });
    }
  }, 5000);
}

export async function connectRabbitMQ(logger = console, retries = 10) {
  lastLogger = logger;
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

      await channel.assertExchange(EXCHANGE, "topic", { durable: true });
      logger.info("Connected to RabbitMQ");
      return channel;
    } catch (err) {
      logger.warn(`RabbitMQ connection attempt ${i} failed, retrying...`, { error: err.message });
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  throw new Error("Could not connect to RabbitMQ");
}

export function isRabbitReady() {
  return Boolean(channel);
}

export function publishEvent(routingKey, data, correlationId = null) {
  if (!channel) throw new Error("RabbitMQ channel not initialized");
  const payload = {
    eventId: crypto.randomUUID(),
    correlationId,
    timestamp: new Date().toISOString(),
    data,
  };
  channel.publish(EXCHANGE, routingKey, Buffer.from(JSON.stringify(payload)), { persistent: true });
}

export async function consumePaymentEvents(onEvent, logger = console) {
  lastConsumerCallback = onEvent;
  lastLogger = logger;
  if (!channel) throw new Error("RabbitMQ channel not initialized");

  const queue = "order_payment_updates_queue";
  await channel.assertQueue(queue, { durable: true });
  await channel.bindQueue(queue, EXCHANGE, "payment.succeeded");
  await channel.bindQueue(queue, EXCHANGE, "payment.failed");

  channel.consume(queue, async (msg) => {
    if (!msg) return;
    try {
      const routingKey = msg.fields.routingKey;
      const event = JSON.parse(msg.content.toString());
      await onEvent(routingKey, event);
      channel.ack(msg);
    } catch (err) {
      logger.error("Failed to process payment event in order-service", { error: err.message });
      channel.nack(msg, false, false);
    }
  });
}

export async function closeRabbitMQ() {
  isShuttingDown = true;
  if (channel) await channel.close().catch(() => {});
  if (connection) await connection.close().catch(() => {});
  channel = null;
  connection = null;
}
