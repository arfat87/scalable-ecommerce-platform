import express from "express";
import cors from "cors";
import { createProxyMiddleware } from "http-proxy-middleware";
import { createLogger } from "../../shared/logger/index.js";
import { errorHandler } from "../../shared/errors/index.js";
import { correlationMiddleware } from "./middleware/correlation.middleware.js";
import { rateLimitMiddleware, redis } from "./middleware/rateLimit.middleware.js";
import { jwtAuthMiddleware } from "./middleware/auth.middleware.js";

const app = express();
const PORT = process.env.GATEWAY_PORT || 8000;
const logger = createLogger("api-gateway");

app.use(cors());
app.use(correlationMiddleware);
app.use(rateLimitMiddleware);

// Structured request log
app.use((req, res, next) => {
  const start = Date.now();
  res.on("finish", () => {
    logger.info("HTTP request", {
      method: req.method,
      path: req.originalUrl,
      statusCode: res.statusCode,
      durationMs: Date.now() - start,
      correlationId: req.headers["x-correlation-id"],
    });
  });
  next();
});

app.get("/health", async (_req, res) => {
  try {
    await redis.ping();
    res.status(200).json({ status: "healthy", service: "api-gateway", redis: "connected" });
  } catch (err) {
    res.status(503).json({ status: "unhealthy", service: "api-gateway", error: err.message });
  }
});

app.use(jwtAuthMiddleware);

const makeProxy = (prefix, target) =>
  createProxyMiddleware({
    target,
    changeOrigin: true,
    proxyTimeout: 5000,
    // "/api/auth/register" -> "/register", "/api/orders" -> "/" (mount prefix hata ke service ko bhejo)
    pathRewrite: (path) => {
      const stripped = path.replace(new RegExp(`^${prefix}`), "");
      return stripped.startsWith("/") ? stripped : `/${stripped}`;
    },
    onError: (err, req, res) => {
      logger.error("Upstream proxy error", {
        target,
        error: err.message,
        correlationId: req.headers["x-correlation-id"],
      });
      res.status(502).json({
        errorCode: "UPSTREAM_UNAVAILABLE",
        message: "Target service is currently unavailable",
        correlationId: req.headers["x-correlation-id"],
      });
    },
  });

// Service Routes (baaki services ready hote hi automatically work karengi)
app.use("/api/auth", makeProxy("/api/auth", process.env.AUTH_SERVICE_URL || "http://auth-service:8001"));
app.use("/api/products", makeProxy("/api/products", process.env.PRODUCT_SERVICE_URL || "http://product-service:8002"));
app.use("/api/cart", makeProxy("/api/cart", process.env.CART_SERVICE_URL || "http://cart-service:8003"));
app.use("/api/orders", makeProxy("/api/orders", process.env.ORDER_SERVICE_URL || "http://order-service:8004"));
app.use("/api/payments", makeProxy("/api/payments", process.env.PAYMENT_SERVICE_URL || "http://payment-service:8005"));

app.use(errorHandler);

const server = app.listen(PORT, () => {
  logger.info(`API Gateway listening on port ${PORT}`);
});

const shutdown = () => {
  logger.info("Shutting down api-gateway...");
  server.close(async () => {
    await redis.quit();
    process.exit(0);
  });
};

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
