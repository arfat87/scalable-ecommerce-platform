import Redis from "ioredis";

export const redis = new Redis(process.env.REDIS_URL || "redis://redis:6379", {
  maxRetriesPerRequest: 2,
});

const WINDOW_SECONDS = 60;
const MAX_REQUESTS = 100;

export async function rateLimitMiddleware(req, res, next) {
  try {
    const key = `ratelimit:${req.ip}`;
    const count = await redis.incr(key);
    if (count === 1) {
      await redis.expire(key, WINDOW_SECONDS);
    }

    res.setHeader("X-RateLimit-Limit", MAX_REQUESTS);
    res.setHeader("X-RateLimit-Remaining", Math.max(0, MAX_REQUESTS - count));

    if (count > MAX_REQUESTS) {
      return res.status(429).json({
        errorCode: "RATE_LIMIT_EXCEEDED",
        message: "Too many requests, please try again later",
        correlationId: req.headers["x-correlation-id"],
      });
    }
    next();
  } catch {
    // Fail-open agar Redis temporarily down ho
    next();
  }
}
