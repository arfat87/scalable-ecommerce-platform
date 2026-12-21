import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  resolveCartOwner,
  formatCart,
  GUEST_CART_TTL_SECONDS,
} from "../src/controllers/cart.controller.js";
import { handlePaymentSucceededEvent, createMessaging } from "../src/messaging.js";
import { createApp } from "../src/index.js";

function createMockRedis() {
  const hashes = new Map();
  const ttls = new Map();
  let pingError = null;

  return {
    _hashes: hashes,
    _ttls: ttls,
    setPingError(err) {
      pingError = err;
    },
    async ping() {
      if (pingError) throw pingError;
      return "PONG";
    },
    async hgetall(key) {
      const map = hashes.get(key);
      if (!map) return {};
      return Object.fromEntries(map.entries());
    },
    async hget(key, field) {
      const map = hashes.get(key);
      return map ? (map.get(field) ?? null) : null;
    },
    async hset(key, field, value) {
      if (!hashes.has(key)) hashes.set(key, new Map());
      hashes.get(key).set(field, value);
      return 1;
    },
    async hdel(key, field) {
      const map = hashes.get(key);
      if (!map) return 0;
      return map.delete(field) ? 1 : 0;
    },
    async del(key) {
      ttls.delete(key);
      return hashes.delete(key) ? 1 : 0;
    },
    async expire(key, seconds) {
      ttls.set(key, seconds);
      return 1;
    },
  };
}

const silentLogger = {
  info() {},
  warn() {},
  error() {},
};

describe("Cart Owner Resolution", () => {
  it("resolves authenticated user cart without TTL", () => {
    const owner = resolveCartOwner({ headers: { "x-user-id": "42" } });
    assert.deepEqual(owner, {
      key: "cart:user:42",
      ttl: null,
      ownerType: "user",
      ownerId: "42",
    });
  });

  it("resolves guest cart with 7-day TTL", () => {
    const owner = resolveCartOwner({ headers: { "x-guest-id": "guest-abc" } });
    assert.deepEqual(owner, {
      key: "cart:guest:guest-abc",
      ttl: GUEST_CART_TTL_SECONDS,
      ownerType: "guest",
      ownerId: "guest-abc",
    });
    assert.equal(GUEST_CART_TTL_SECONDS, 604800);
  });

  it("prefers x-user-id over x-guest-id when both are present", () => {
    const owner = resolveCartOwner({
      headers: { "x-user-id": "99", "x-guest-id": "guest-xyz" },
    });
    assert.equal(owner.key, "cart:user:99");
    assert.equal(owner.ttl, null);
  });

  it("throws 401 UNAUTHORIZED when neither header is present", () => {
    assert.throws(
      () => resolveCartOwner({ headers: {} }),
      (err) => err.statusCode === 401 && err.errorCode === "UNAUTHORIZED"
    );
  });
});

describe("formatCart helper", () => {
  it("returns empty cart for empty object", () => {
    assert.deepEqual(formatCart({}), { items: [], itemCount: 0, subtotal: 0 });
    assert.deepEqual(formatCart(null), { items: [], itemCount: 0, subtotal: 0 });
  });

  it("computes itemCount and rounds subtotal to 2 decimals", () => {
    const raw = {
      p1: JSON.stringify({
        productId: "p1",
        name: "Widget",
        unitPrice: 19.99,
        quantity: 3,
        imageUrl: "https://example.com/1.png",
      }),
      p2: JSON.stringify({
        productId: "p2",
        name: "Gadget",
        unitPrice: 0.1,
        quantity: 2,
        imageUrl: null,
      }),
    };

    const result = formatCart(raw);
    assert.equal(result.items.length, 2);
    assert.equal(result.itemCount, 5);
    assert.equal(result.subtotal, 60.17);
  });
});

describe("Cart HTTP API", () => {
  let redis;
  let server;
  let baseUrl;

  beforeEach(async () => {
    redis = createMockRedis();
    const app = createApp({ redis, logger: silentLogger });
    await new Promise((resolve) => {
      server = app.listen(0, () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it("returns 401 when identity headers are missing", async () => {
    const res = await fetch(`${baseUrl}/api/cart`);
    assert.equal(res.status, 401);
    const body = await res.json();
    assert.equal(body.errorCode, "UNAUTHORIZED");
  });

  it("adds, increments, updates, removes items, and clears user cart", async () => {
    const headers = {
      "Content-Type": "application/json",
      "X-User-Id": "7",
      "X-Correlation-ID": "corr-123",
    };

    // Add new item via /api/cart/items
    let res = await fetch(`${baseUrl}/api/cart/items`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        productId: "prod-1",
        name: "Laptop",
        unitPrice: 999.99,
        quantity: 1,
        imageUrl: "https://img/laptop.png",
      }),
    });
    assert.equal(res.status, 201);
    assert.equal(res.headers.get("x-correlation-id"), "corr-123");
    let body = await res.json();
    assert.equal(body.itemCount, 1);
    assert.equal(body.subtotal, 999.99);
    assert.equal(redis._ttls.has("cart:user:7"), false);

    // Increment existing item via /items (root mount)
    res = await fetch(`${baseUrl}/items`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        productId: "prod-1",
        name: "Laptop",
        unitPrice: 999.99,
        quantity: 2,
      }),
    });
    assert.equal(res.status, 200);
    body = await res.json();
    assert.equal(body.itemCount, 3);
    assert.equal(body.subtotal, 2999.97);

    // Update quantity via PUT /api/cart/items/:productId
    res = await fetch(`${baseUrl}/api/cart/items/prod-1`, {
      method: "PUT",
      headers,
      body: JSON.stringify({ quantity: 2 }),
    });
    assert.equal(res.status, 200);
    body = await res.json();
    assert.equal(body.itemCount, 2);
    assert.equal(body.subtotal, 1999.98);

    // Setting quantity <= 0 deletes the item
    res = await fetch(`${baseUrl}/api/cart/items/prod-1`, {
      method: "PUT",
      headers,
      body: JSON.stringify({ quantity: 0 }),
    });
    assert.equal(res.status, 200);
    body = await res.json();
    assert.equal(body.itemCount, 0);
    assert.equal(body.items.length, 0);

    // Add two items, delete one, then clear cart
    await fetch(`${baseUrl}/items`, {
      method: "POST",
      headers,
      body: JSON.stringify({ productId: "p1", name: "A", unitPrice: 10, quantity: 1 }),
    });
    await fetch(`${baseUrl}/items`, {
      method: "POST",
      headers,
      body: JSON.stringify({ productId: "p2", name: "B", unitPrice: 25.5, quantity: 2 }),
    });

    res = await fetch(`${baseUrl}/api/cart/items/p1`, { method: "DELETE", headers });
    assert.equal(res.status, 200);
    body = await res.json();
    assert.equal(body.itemCount, 2);
    assert.equal(body.subtotal, 51);

    res = await fetch(`${baseUrl}/api/cart`, { method: "DELETE", headers });
    assert.equal(res.status, 200);
    body = await res.json();
    assert.deepEqual(body, { items: [], itemCount: 0, subtotal: 0 });
  });

  it("sets 7-day TTL on guest cart writes", async () => {
    const res = await fetch(`${baseUrl}/api/cart/items`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Guest-Id": "g-555",
      },
      body: JSON.stringify({
        productId: "p1",
        name: "Book",
        unitPrice: 15.25,
        quantity: 2,
      }),
    });
    assert.equal(res.status, 201);
    assert.equal(redis._ttls.get("cart:guest:g-555"), 604800);
  });

  it("validates POST /items payload and returns 400 on invalid input", async () => {
    const res = await fetch(`${baseUrl}/api/cart/items`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-User-Id": "7",
      },
      body: JSON.stringify({
        productId: "p1",
        name: "Book",
        unitPrice: 10,
        quantity: 0,
      }),
    });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.errorCode, "VALIDATION_ERROR");
  });

  it("returns 200 on /health when Redis responds and 503 when Redis fails", async () => {
    let res = await fetch(`${baseUrl}/health`);
    assert.equal(res.status, 200);
    let body = await res.json();
    assert.equal(body.status, "healthy");

    redis.setPingError(new Error("Redis down"));
    res = await fetch(`${baseUrl}/health`);
    assert.equal(res.status, 503);
    body = await res.json();
    assert.equal(body.status, "unhealthy");
  });

  it("exposes Prometheus metrics on GET /metrics", async () => {
    await fetch(`${baseUrl}/health`);
    const res = await fetch(`${baseUrl}/metrics`);
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.match(text, /http_requests_total/);
  });
});

describe("Payment Succeeded Messaging Consumer", () => {
  it("deletes cart:user:<userId> on payment.succeeded event", async () => {
    const redis = createMockRedis();
    await redis.hset("cart:user:42", "p1", JSON.stringify({ productId: "p1", quantity: 1 }));

    const cleared = await handlePaymentSucceededEvent(
      {
        eventId: "evt-1",
        correlationId: "corr-9",
        data: { paymentId: 10, orderId: 20, userId: 42, amount: 100 },
      },
      { redis, logger: silentLogger }
    );

    assert.equal(cleared, true);
    assert.deepEqual(await redis.hgetall("cart:user:42"), {});
  });

  it("does not crash startup when RabbitMQ is unreachable", async () => {
    const redis = createMockRedis();
    const failingAmqp = {
      async connect() {
        throw new Error("ECONNREFUSED");
      },
    };

    const messaging = createMessaging({
      redis,
      logger: silentLogger,
      amqpLib: failingAmqp,
      initialDelayMs: 60000,
    });

    await assert.doesNotReject(() => messaging.start());
    assert.equal(messaging.isConnected(), false);
    await messaging.close();
  });
});
