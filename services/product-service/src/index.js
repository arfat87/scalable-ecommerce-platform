import crypto from "crypto";
import path from "path";
import { fileURLToPath } from "url";
import express from "express";
import mongoose from "mongoose";
import productRoutes from "./routes/product.routes.js";
import { redis, pingRedis, closeRedis } from "./cache/product.cache.js";
import { startGrpcServer, shutdownGrpcServer } from "./grpc/inventory.server.js";
import { startMessaging } from "./messaging.js";
import { createLogger } from "../../../shared/logger/index.js";
import { errorHandler } from "../../../shared/errors/index.js";
import { metricsMiddleware, metricsHandler } from "../../../shared/metrics/index.js";
import { registerService, deregisterService } from "../../../shared/discovery-client/index.js";

const SERVICE_NAME = "product-service";
const PORT = Number(process.env.PRODUCT_PORT || 8002);
const GRPC_PORT = Number(process.env.PRODUCT_GRPC_PORT || 50051);
const MONGO_URI = process.env.MONGO_URI || "mongodb://mongo:27017/product_db";

const logger = createLogger(SERVICE_NAME);

export function createApp() {
  const app = express();

  app.use(express.json());
  app.use(metricsMiddleware(SERVICE_NAME));

  // Structured JSON HTTP request logging with X-Correlation-ID
  app.use((req, res, next) => {
    const correlationId = req.headers["x-correlation-id"] || crypto.randomUUID();
    req.headers["x-correlation-id"] = correlationId;
    res.setHeader("X-Correlation-ID", correlationId);

    const startTime = process.hrtime.bigint();
    res.on("finish", () => {
      const durationMs = Number(process.hrtime.bigint() - startTime) / 1e6;
      logger.info("HTTP request completed", {
        method: req.method,
        path: req.originalUrl || req.url,
        statusCode: res.statusCode,
        durationMs: Number(durationMs.toFixed(2)),
        correlationId,
      });
    });

    next();
  });

  app.get("/health", async (_req, res) => {
    const mongoReady = mongoose.connection.readyState === 1;
    const redisReady = await pingRedis();

    if (mongoReady && redisReady) {
      return res.status(200).json({
        status: "healthy",
        service: SERVICE_NAME,
        db: "connected",
        redis: "connected",
      });
    }

    logger.warn("Health check degraded", { mongoReady, redisReady });
    return res.status(503).json({
      status: "unhealthy",
      service: SERVICE_NAME,
      db: mongoReady ? "connected" : "disconnected",
      redis: redisReady ? "connected" : "disconnected",
    });
  });

  app.get("/metrics", metricsHandler);

  app.use("/api/products", productRoutes);
  app.use("/", productRoutes);

  app.use(errorHandler);

  return app;
}

async function start() {
  let httpServer = null;
  let grpcServer = null;
  let messaging = null;
  let serviceId = null;
  let shuttingDown = false;

  try {
    await mongoose.connect(MONGO_URI);
    logger.info("Connected to MongoDB");

    try {
      await redis.connect();
      logger.info("Connected to Redis");
    } catch (err) {
      logger.warn("Initial Redis connection failed (continuing fail-open)", { error: err.message });
    }

    const app = createApp();
    httpServer = app.listen(PORT, () => {
      logger.info(`Product service HTTP listening on port ${PORT}`);
    });

    grpcServer = await startGrpcServer({ port: GRPC_PORT, logger });
    messaging = startMessaging({ logger });

    const registration = await registerService({
      name: SERVICE_NAME,
      port: PORT,
      healthPath: "/health",
    });
    serviceId = registration?.serviceId || null;

    const shutdown = async (signal) => {
      if (shuttingDown) return;
      shuttingDown = true;
      logger.info(`Received ${signal}; shutting down ${SERVICE_NAME}...`);

      try {
        if (serviceId) {
          await deregisterService(serviceId);
        }
      } catch (err) {
        logger.warn("Consul deregistration failed", { error: err.message });
      }

      await new Promise((resolve) => {
        if (!httpServer) return resolve();
        httpServer.close(() => resolve());
      });

      await shutdownGrpcServer(grpcServer);

      if (messaging) {
        await messaging.close();
      }

      await closeRedis();

      try {
        await mongoose.disconnect();
      } catch (err) {
        logger.warn("MongoDB disconnect failed", { error: err.message });
      }

      logger.info(`${SERVICE_NAME} shutdown complete`);
      process.exit(0);
    };

    process.on("SIGTERM", () => shutdown("SIGTERM"));
    process.on("SIGINT", () => shutdown("SIGINT"));
  } catch (err) {
    logger.error(`Failed to start ${SERVICE_NAME}`, { error: err.message });
    process.exit(1);
  }
}

const isMain =
  Boolean(process.argv[1]) &&
  path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1]);
if (isMain) {
  start();
}
