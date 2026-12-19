import express from "express";
import { pool, initAuthDb } from "./db.js";
import authRoutes from "./routes/auth.routes.js";
import { createLogger } from "../../../shared/logger/index.js";
import { errorHandler } from "../../../shared/errors/index.js";

const app = express();
const PORT = process.env.AUTH_PORT || 8001;
const logger = createLogger("auth-service");

app.use(express.json());

app.get("/health", async (_req, res) => {
  try {
    await pool.query("SELECT 1");
    res.status(200).json({ status: "healthy", service: "auth-service", db: "connected" });
  } catch (err) {
    logger.error("Health check failed", { error: err.message });
    res.status(503).json({ status: "unhealthy", service: "auth-service", db: "disconnected" });
  }
});

app.use("/api/auth", authRoutes); // gateway full path bheje tab bhi kaam kare
app.use("/", authRoutes);
app.use(errorHandler);

async function start() {
  try {
    await initAuthDb();
    logger.info("Auth database tables verified");

    const server = app.listen(PORT, () => {
      logger.info(`Auth service listening on port ${PORT}`);
    });

    const shutdown = () => {
      logger.info("Shutting down auth-service...");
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

start();
