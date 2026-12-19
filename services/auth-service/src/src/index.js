import express from "express";
import pg from "pg";
import { createLogger } from "../../../shared/logger/index.js";
import { errorHandler } from "../../../shared/errors/index.js";

const app = express();
const PORT = process.env.AUTH_PORT || 8001;
const logger = createLogger("auth-service");

const pool = new pg.Pool({
    host: process.env.POSTGRES_HOST || "postgres",
    port: Number(process.env.POSTGRES_PORT || 5432),
    user: process.env.POSTGRES_USER,
    password: process.env.POSTGRES_PASSWORD,
    database: "auth_db",
});

app.use(express.json());

// Real health check (DB connectivity verify karta hai)
app.get("/health", async (_req, res) => {
    try {
        await pool.query("SELECT 1");
        res.status(200).json({ status: "healthy", service: "auth-service", db: "connected" });
    } catch (err) {
        logger.error("Health check failed", { error: err.message });
        res.status(503).json({ status: "unhealthy", service: "auth-service", db: "disconnected" });
    }
});

app.use(errorHandler);

const server = app.listen(PORT, () => {
    logger.info(`Auth service listening on port ${PORT}`);
});

// Graceful shutdown
const shutdown = async () => {
    logger.info("Shutting down auth-service...");
    server.close(async () => {
        await pool.end();
        process.exit(0);
    });
};

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
