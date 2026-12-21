import Redis from "ioredis";
import { RATE_LIMIT } from "../../config/routes.config.js";

export const redis = new Redis(process.env.REDIS_URL || "redis://redis:6379", {
  maxRetriesPerRequest: 2,
  lazyConnect: true,
});

// Prevent unhandled error events when Redis is temporarily unavailable
redis.on("error", () => {});

export function createRateLimitMiddleware(redisClient = redis, config = RATE_LIMIT) {
  const { windowSeconds, maxRequests } = config;

  return async function rateLimit(req, res, next) {
    try {
      const userId = req.headers["x-user-id"];
      const key = userId ? `ratelimit:user:${userId}` : `ratelimit:ip:${req.ip}`;
      const count = await redisClient.incr(key);
      if (count === 1) {
        await redisClient.expire(key, windowSeconds);
      }

      res.setHeader("X-RateLimit-Limit", maxRequests);
      res.setHeader("X-RateLimit-Remaining", Math.max(0, maxRequests - count));

      if (count > maxRequests) {
        return res.status(429).json({
          errorCode: "RATE_LIMIT_EXCEEDED",
          message: "Too many requests, please try again later",
          correlationId: req.headers["x-correlation-id"] || null,
        });
      }
      next();
    } catch {
      // Fail-open if Redis is temporarily unavailable
      next();
    }
  };
}

export const rateLimitMiddleware = createRateLimitMiddleware();
