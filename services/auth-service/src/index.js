import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { pool, initAuthDb } from "./db.js";
import authRoutes from "./routes/auth.routes.js";
import { seedAdminUser } from "./controllers/auth.controller.js";
import { createLogger } from "../../../shared/logger/index.js";
import { errorHandler } from "../../../shared/errors/index.js";
import { metricsMiddleware, metricsHandler } from "../../../shared/metrics/index.js";
import { registerService, deregisterService } from "../../../shared/discovery-client/index.js";

export const app = express();
const PORT = Number(process.env.AUTH_PORT || 8001);
const logger = createLogger("auth-service");

app.use(express.json());
app.use(metricsMiddleware("auth-service"));

app.use((req, res, next) => {
  const correlationId = req.headers["x-correlation-id"] || crypto.randomUUID();
  req.headers["x-correlation-id"] = correlationId;
  res.setHeader("X-Correlation-ID", correlationId);
  const start = Date.now();

  res.on("finish", () => {
    logger.info("HTTP request", {
      method: req.method,
      path: req.originalUrl || req.url,
      statusCode: res.statusCode,
      durationMs: Date.now() - start,
      correlationId,
    });
  });

  next();
});

app.get("/health", async (_req, res) => {
  try {
    await pool.query("SELECT 1");
    res.status(200).json({ status: "healthy", service: "auth-service", db: "connected" });
  } catch (err) {
    logger.error("Health check failed", { error: err.message });
    res.status(503).json({ status: "unhealthy", service: "auth-service", db: "disconnected" });
  }
});

app.get("/metrics", metricsHandler);

app.use("/api/auth", authRoutes); // gateway full path bheje tab bhi kaam kare
app.use("/", authRoutes);
app.use(errorHandler);

export async function start() {
  try {
    await initAuthDb();
    logger.info("Auth database tables verified");

    await seedAdminUser(logger);

    const server = app.listen(PORT, () => {
      logger.info(`Auth service listening on port ${PORT}`);
    });

    const { serviceId } = await registerService({
      name: "auth-service",
      port: PORT,
      healthPath: "/health",
    });

    let shuttingDown = false;
    const shutdown = async () => {
      if (shuttingDown) return;
      shuttingDown = true;
      logger.info("Shutting down auth-service...");
      try {
        await deregisterService(serviceId);
      } catch (err) {
        logger.warn("Failed to deregister auth-service from Consul", { error: err.message });
      }
      server.close(async () => {
        await pool.end();
        process.exit(0);
      });
    };

    process.on("SIGTERM", shutdown);
    process.on("SIGINT", shutdown);
  } catch (err) {
    logger.error("Failed to start auth-service", { error: err.message });
    process.exit(1);
  }
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  start();
}
