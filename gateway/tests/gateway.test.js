import { describe, it } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import { ROUTES, RATE_LIMIT, CIRCUIT_BREAKER } from "../config/routes.config.js";
import { jwtAuthMiddleware } from "../src/middleware/auth.middleware.js";
import { createRateLimitMiddleware } from "../src/middleware/rateLimit.middleware.js";
import { CircuitBreaker } from "../src/middleware/circuitBreaker.js";

const TEST_SECRET = process.env.JWT_ACCESS_SECRET || "dev_access_secret";

function createMockRes() {
  const headers = {};
  let statusCode = 200;
  let body = null;
  return {
    headers,
    get statusCode() {
      return statusCode;
    },
    get body() {
      return body;
    },
    setHeader(key, value) {
      headers[key] = value;
    },
    status(code) {
      statusCode = code;
      return this;
    },
    json(payload) {
      body = payload;
      return this;
    },
  };
}

describe("routes.config.js", () => {
  it("exports all 5 service routes with prefix, serviceName, and fallbackUrl", () => {
    assert.equal(ROUTES.length, 5);
    const serviceNames = ROUTES.map((r) => r.serviceName);
    assert.deepEqual(serviceNames, [
      "auth-service",
      "product-service",
      "cart-service",
      "order-service",
      "payment-service",
    ]);
    for (const route of ROUTES) {
      assert.ok(route.prefix.startsWith("/api/"));
      assert.ok(route.fallbackUrl.startsWith("http://"));
    }
  });

  it("exports RATE_LIMIT and CIRCUIT_BREAKER defaults", () => {
    assert.equal(RATE_LIMIT.windowSeconds, 60);
    assert.equal(RATE_LIMIT.maxRequests, 100);
    assert.equal(CIRCUIT_BREAKER.failureThreshold, 5);
    assert.equal(CIRCUIT_BREAKER.resetTimeoutMs, 15000);
  });
});

describe("jwtAuthMiddleware", () => {
  it("strips spoofed x-user-id and x-user-role headers on public routes", () => {
    const req = {
      method: "GET",
      path: "/api/products",
      headers: {
        "x-user-id": "999",
        "x-user-role": "ADMIN",
      },
    };
    let nextErr = "NOT_CALLED";
    jwtAuthMiddleware(req, createMockRes(), (err) => {
      nextErr = err;
    });

    assert.equal(nextErr, undefined);
    assert.equal(req.headers["x-user-id"], undefined);
    assert.equal(req.headers["x-user-role"], undefined);
  });

  it("allows GET /health and GET /metrics without Authorization header", () => {
    for (const path of ["/health", "/metrics", "/api/auth/health", "/api/products/123"]) {
      const req = { method: "GET", path, headers: {} };
      let nextErr = "NOT_CALLED";
      jwtAuthMiddleware(req, createMockRes(), (err) => {
        nextErr = err;
      });
      assert.equal(nextErr, undefined, `Expected ${path} to be public`);
    }
  });

  it("rejects protected routes without Authorization header", () => {
    const req = { method: "GET", path: "/api/orders", headers: {} };
    let capturedErr;
    jwtAuthMiddleware(req, createMockRes(), (err) => {
      capturedErr = err;
    });

    assert.equal(capturedErr.statusCode, 401);
    assert.equal(capturedErr.errorCode, "UNAUTHORIZED");
  });

  it("verifies valid Bearer token and sets x-user-id and x-user-role", () => {
    const token = jwt.sign({ userId: 42, role: "ADMIN" }, TEST_SECRET);
    const req = {
      method: "POST",
      path: "/api/products",
      headers: { authorization: `Bearer ${token}` },
    };
    let nextErr = "NOT_CALLED";
    jwtAuthMiddleware(req, createMockRes(), (err) => {
      nextErr = err;
    });

    assert.equal(nextErr, undefined);
    assert.equal(req.headers["x-user-id"], "42");
    assert.equal(req.headers["x-user-role"], "ADMIN");
  });

  it("rejects invalid Bearer token with 401 INVALID_TOKEN", () => {
    const req = {
      method: "GET",
      path: "/api/orders",
      headers: { authorization: "Bearer invalid.jwt.token" },
    };
    let capturedErr;
    jwtAuthMiddleware(req, createMockRes(), (err) => {
      capturedErr = err;
    });

    assert.equal(capturedErr.statusCode, 401);
    assert.equal(capturedErr.errorCode, "INVALID_TOKEN");
  });

  it("allows /api/cart requests with x-guest-id when no Authorization header is present", () => {
    const req = {
      method: "POST",
      path: "/api/cart/items",
      headers: { "x-guest-id": "guest-abc-123" },
    };
    let nextErr = "NOT_CALLED";
    jwtAuthMiddleware(req, createMockRes(), (err) => {
      nextErr = err;
    });

    assert.equal(nextErr, undefined);
    assert.equal(req.headers["x-user-id"], undefined);
    assert.equal(req.headers["x-guest-id"], "guest-abc-123");
  });

  it("verifies JWT on /api/cart requests when Authorization Bearer token is present", () => {
    const token = jwt.sign({ userId: 7, role: "CUSTOMER" }, TEST_SECRET);
    const req = {
      method: "GET",
      path: "/api/cart",
      headers: { authorization: `Bearer ${token}` },
    };
    let nextErr = "NOT_CALLED";
    jwtAuthMiddleware(req, createMockRes(), (err) => {
      nextErr = err;
    });

    assert.equal(nextErr, undefined);
    assert.equal(req.headers["x-user-id"], "7");
    assert.equal(req.headers["x-user-role"], "CUSTOMER");
  });

  it("rejects /api/cart requests with neither Authorization nor x-guest-id", () => {
    const req = {
      method: "GET",
      path: "/api/cart",
      headers: {},
    };
    let capturedErr;
    jwtAuthMiddleware(req, createMockRes(), (err) => {
      capturedErr = err;
    });

    assert.equal(capturedErr.statusCode, 401);
    assert.equal(capturedErr.errorCode, "UNAUTHORIZED");
  });
});

describe("rateLimitMiddleware", () => {
  it("keys by ratelimit:user:<userId> when authenticated", async () => {
    const keys = [];
    const mockRedis = {
      async incr(key) {
        keys.push(key);
        return 1;
      },
      async expire() {
        return 1;
      },
    };
    const middleware = createRateLimitMiddleware(mockRedis, { windowSeconds: 60, maxRequests: 5 });
    const req = { ip: "127.0.0.1", headers: { "x-user-id": "42" } };
    const res = createMockRes();
    let calledNext = false;

    await middleware(req, res, () => {
      calledNext = true;
    });

    assert.equal(calledNext, true);
    assert.deepEqual(keys, ["ratelimit:user:42"]);
    assert.equal(res.headers["X-RateLimit-Limit"], 5);
    assert.equal(res.headers["X-RateLimit-Remaining"], 4);
  });

  it("keys by ratelimit:ip:<ip> when unauthenticated and returns 429 when exceeded", async () => {
    const keys = [];
    const mockRedis = {
      async incr(key) {
        keys.push(key);
        return 6;
      },
      async expire() {
        return 1;
      },
    };
    const middleware = createRateLimitMiddleware(mockRedis, { windowSeconds: 60, maxRequests: 5 });
    const req = { ip: "10.0.0.5", headers: { "x-correlation-id": "corr-1" } };
    const res = createMockRes();
    let calledNext = false;

    await middleware(req, res, () => {
      calledNext = true;
    });

    assert.equal(calledNext, false);
    assert.deepEqual(keys, ["ratelimit:ip:10.0.0.5"]);
    assert.equal(res.statusCode, 429);
    assert.equal(res.body.errorCode, "RATE_LIMIT_EXCEEDED");
    assert.equal(res.body.correlationId, "corr-1");
  });

  it("fails open when Redis throws an error", async () => {
    const mockRedis = {
      async incr() {
        throw new Error("Redis connection refused");
      },
    };
    const middleware = createRateLimitMiddleware(mockRedis, { windowSeconds: 60, maxRequests: 5 });
    const req = { ip: "10.0.0.5", headers: {} };
    const res = createMockRes();
    let calledNext = false;

    await middleware(req, res, () => {
      calledNext = true;
    });

    assert.equal(calledNext, true);
  });
});

describe("CircuitBreaker", () => {
  it("opens after 5 consecutive failures and returns 503 SERVICE_CIRCUIT_OPEN", () => {
    let currentTime = 1000;
    const breaker = new CircuitBreaker("product-service", {
      failureThreshold: 5,
      resetTimeoutMs: 15000,
      now: () => currentTime,
    });
    const mw = breaker.middleware();

    for (let i = 0; i < 4; i += 1) {
      breaker.recordFailure();
      assert.equal(breaker.state, "CLOSED");
    }

    breaker.recordFailure();
    assert.equal(breaker.state, "OPEN");

    const req = { headers: { "x-correlation-id": "corr-cb" } };
    const res = createMockRes();
    let calledNext = false;
    mw(req, res, () => {
      calledNext = true;
    });

    assert.equal(calledNext, false);
    assert.equal(res.statusCode, 503);
    assert.equal(res.body.errorCode, "SERVICE_CIRCUIT_OPEN");
    assert.equal(res.body.correlationId, "corr-cb");
  });

  it("transitions to HALF_OPEN after 15s and closes on success or re-opens on failure", () => {
    let currentTime = 1000;
    const breaker = new CircuitBreaker("cart-service", {
      failureThreshold: 5,
      resetTimeoutMs: 15000,
      now: () => currentTime,
    });
    const mw = breaker.middleware();

    for (let i = 0; i < 5; i += 1) {
      breaker.recordFailure();
    }
    assert.equal(breaker.state, "OPEN");

    // Advance 15 seconds -> HALF_OPEN allows probe
    currentTime += 15000;
    let calledNext = false;
    mw({ headers: {} }, createMockRes(), () => {
      calledNext = true;
    });
    assert.equal(calledNext, true);
    assert.equal(breaker.state, "HALF_OPEN");

    // Failure during HALF_OPEN re-opens immediately
    breaker.recordFailure();
    assert.equal(breaker.state, "OPEN");

    // Advance another 15 seconds -> HALF_OPEN -> success closes breaker
    currentTime += 15000;
    assert.equal(breaker.canExecute(), true);
    assert.equal(breaker.state, "HALF_OPEN");
    breaker.recordSuccess();
    assert.equal(breaker.state, "CLOSED");
    assert.equal(breaker.failureCount, 0);
  });
});
