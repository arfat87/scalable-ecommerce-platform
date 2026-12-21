import Redis from "ioredis";

export function createRedisClient(logger, url = process.env.REDIS_URL || "redis://redis:6379") {
  const client = new Redis(url, {
    maxRetriesPerRequest: 3,
    retryStrategy(times) {
      return Math.min(times * 500, 5000);
    },
  });

  client.on("connect", () => {
    logger?.info("Connected to Redis");
  });

  client.on("error", (err) => {
    logger?.error("Redis client error", { error: err.message });
  });

  return client;
}
