import express from "express";
import cors from "cors";
import { createProxyMiddleware } from "http-proxy-middleware";
import { createLogger } from "../../shared/logger/index.js";
import { errorHandler } from "../../shared/errors/index.js";
import { metricsMiddleware, metricsHandler } from "../../shared/metrics/index.js";
import { registerService, deregisterService, discoverService } from "../../shared/discovery-client/index.js";
import { ROUTES, CIRCUIT_BREAKER } from "../config/routes.config.js";
import { correlationMiddleware } from "./middleware/correlation.middleware.js";
import { rateLimitMiddleware, redis } from "./middleware/rateLimit.middleware.js";
import { jwtAuthMiddleware } from "./middleware/auth.middleware.js";
import { CircuitBreaker } from "./middleware/circuitBreaker.js";

const app = express();
const PORT = Number(process.env.GATEWAY_PORT) || 8000;
const logger = createLogger("api-gateway");

// Basic security headers
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  next();
});

app.use(cors());
app.use(correlationMiddleware);
app.use(metricsMiddleware("api-gateway"));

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

app.get("/metrics", metricsHandler);

// Auth runs before rate limiting so authenticated users are keyed by verified x-user-id
app.use(jwtAuthMiddleware);
app.use(rateLimitMiddleware);

const makeProxy = (route, breaker) =>
  createProxyMiddleware({
    target: route.fallbackUrl,
    router: async () => discoverService(route.serviceName, route.fallbackUrl),
    changeOrigin: true,
    proxyTimeout: 5000,
    // Strip mount prefix (e.g. "/api/orders" -> "/", "/api/payments/pay" -> "/pay")
    pathRewrite: (path) => {
      const stripped = path.replace(new RegExp(`^${route.prefix}`), "");
      return stripped.startsWith("/") ? stripped : `/${stripped}`;
    },
    onProxyRes: (proxyRes) => {
      if (proxyRes.statusCode >= 500) {
        breaker.recordFailure();
      } else {
        breaker.recordSuccess();
      }
    },
    onError: (err, req, res) => {
      breaker.recordFailure();
      logger.error("Upstream proxy error", {
        serviceName: route.serviceName,
        fallbackUrl: route.fallbackUrl,
        error: err.message,
        correlationId: req.headers["x-correlation-id"],
      });
      if (!res.headersSent) {
        res.status(502).json({
          errorCode: "UPSTREAM_UNAVAILABLE",
          message: "Target service is currently unavailable",
          correlationId: req.headers["x-correlation-id"] || null,
        });
      }
    },
  });

for (const route of ROUTES) {
  const breaker = new CircuitBreaker(route.serviceName, CIRCUIT_BREAKER);
  app.use(route.prefix, breaker.middleware(), makeProxy(route, breaker));
}

app.use(errorHandler);

let registeredServiceId = null;

const server = app.listen(PORT, async () => {
  logger.info(`API Gateway listening on port ${PORT}`);
  const registration = await registerService({
    name: "api-gateway",
    port: PORT,
    healthPath: "/health",
  });
  registeredServiceId = registration?.serviceId || null;
});

const shutdown = async () => {
  logger.info("Shutting down api-gateway...");
  if (registeredServiceId) {
    await deregisterService(registeredServiceId);
  }
  server.close(async () => {
    try {
      await redis.quit();
    } catch {
      // Ignore redis quit errors during shutdown
    }
    process.exit(0);
  });
};

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
