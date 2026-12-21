import Redis from "ioredis";
import { createLogger } from "../../../../shared/logger/index.js";

const logger = createLogger("product-service");

export const PRODUCT_CACHE_TTL = 300; // seconds

export function createRedisClient(url = process.env.REDIS_URL || "redis://redis:6379") {
  const client = new Redis(url, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    enableReadyCheck: true,
    retryStrategy(times) {
      return Math.min(times * 500, 5000);
    },
  });

  client.on("error", (err) => {
    logger.warn("Redis client error", { error: err.message });
  });

  return client;
}

export const redis = createRedisClient();

export function productCacheKey(id) {
  return `product:${id}`;
}

export async function getCachedProduct(id, client = redis) {
  try {
    const raw = await client.get(productCacheKey(id));
    if (!raw) return null;
    return JSON.parse(raw);
  } catch (err) {
    logger.warn("Redis cache get failed (fail-open)", { id, error: err.message });
    return null;
  }
}

export async function setCachedProduct(id, product, client = redis, ttl = PRODUCT_CACHE_TTL) {
  try {
    await client.set(productCacheKey(id), JSON.stringify(product), "EX", ttl);
  } catch (err) {
    logger.warn("Redis cache set failed (fail-open)", { id, error: err.message });
  }
}

export async function getOrLoadProduct(id, loader, client = redis, ttl = PRODUCT_CACHE_TTL) {
  const cached = await getCachedProduct(id, client);
  if (cached) {
    return { product: cached, cacheHit: true };
  }

  const product = await loader();
  if (product) {
    await setCachedProduct(id, product, client, ttl);
  }
  return { product, cacheHit: false };
}

export async function invalidateProduct(id, client = redis) {
  if (!id) return;
  try {
    await client.del(productCacheKey(id));
  } catch (err) {
    logger.warn("Redis cache invalidation failed (fail-open)", { id, error: err.message });
  }
}

export async function pingRedis(client = redis) {
  try {
    const pong = await client.ping();
    return pong === "PONG";
  } catch {
    return false;
  }
}

export async function closeRedis(client = redis) {
  try {
    if (client.status !== "end") {
      await client.quit();
    }
  } catch {
    client.disconnect();
  }
}
