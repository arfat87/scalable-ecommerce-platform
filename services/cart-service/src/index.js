import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { createLogger } from "../../../shared/logger/index.js";
import { errorHandler } from "../../../shared/errors/index.js";
import { metricsMiddleware, metricsHandler } from "../../../shared/metrics/index.js";
import { registerService, deregisterService } from "../../../shared/discovery-client/index.js";
import { createRedisClient } from "./redis.js";
import { createCartRoutes } from "./routes/cart.routes.js";
import { createMessaging } from "./messaging.js";

const SERVICE_NAME = "cart-service";
const PORT = Number(process.env.CART_PORT || 8003);

export function createApp({ redis, logger = createLogger(SERVICE_NAME) }) {
  const app = express();

  app.use(express.json());
  app.use(metricsMiddleware(SERVICE_NAME));

  // Structured JSON HTTP request logging with X-Correlation-ID
  app.use((req, res, next) => {
    const startTime = Date.now();
    const correlationId = req.headers["x-correlation-id"] || crypto.randomUUID();
    req.headers["x-correlation-id"] = correlationId;
    res.setHeader("X-Correlation-ID", correlationId);

    res.on("finish", () => {
      logger.info("HTTP request completed", {
        method: req.method,
        path: req.originalUrl || req.url,
        statusCode: res.statusCode,
        durationMs: Date.now() - startTime,
        correlationId,
      });
    });

    next();
  });

  app.get("/health", async (_req, res) => {
    try {
      await redis.ping();
      return res.status(200).json({
        status: "healthy",
        service: SERVICE_NAME,
        redis: "connected",
      });
    } catch (err) {
      logger.error("Health check failed", { error: err.message });
      return res.status(503).json({
        status: "unhealthy",
        service: SERVICE_NAME,
        redis: "disconnected",
        error: err.message,
      });
    }
  });

  app.get("/metrics", metricsHandler);

  const cartRoutes = createCartRoutes(redis);
  app.use("/api/cart", cartRoutes);
  app.use("/", cartRoutes);

  app.use(errorHandler);

  return app;
}

async function start() {
  const logger = createLogger(SERVICE_NAME);
  const redis = createRedisClient(logger);
  const messaging = createMessaging({ redis, logger });
  const app = createApp({ redis, logger });

  // Start RabbitMQ consumer without blocking or crashing HTTP startup
  messaging.start();

  const server = app.listen(PORT, async () => {
    logger.info(`Cart service listening on port ${PORT}`);
  });

  const { serviceId } = await registerService({
    name: SERVICE_NAME,
    port: PORT,
    healthPath: "/health",
  });

  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info(`Shutting down ${SERVICE_NAME}...`, { signal });

    server.close(async () => {
      try {
        await deregisterService(serviceId);
      } catch (err) {
        logger.warn("Consul deregistration failed", { error: err.message });
      }
      await messaging.close();
      try {
        await redis.quit();
      } catch (err) {
        logger.warn("Redis quit failed", { error: err.message });
      }
      process.exit(0);
    });
  };

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

const isMainModule =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  start();
}
