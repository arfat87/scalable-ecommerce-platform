import test from "node:test";
import assert from "node:assert/strict";
import { sanitize } from "./index.js";

test("sanitize redacts top-level sensitive keys including camelCase cardNumber", () => {
  const result = sanitize({
    userId: 42,
    password: "secret-password",
    cardNumber: "4111-1111-1111-1111",
    authorization: "Bearer abc.def.ghi",
    token: "tok_123",
  });

  assert.equal(result.userId, 42);
  assert.equal(result.password, "[REDACTED]");
  assert.equal(result.cardNumber, "[REDACTED]");
  assert.equal(result.authorization, "[REDACTED]");
  assert.equal(result.token, "[REDACTED]");
});

test("sanitize recursively redacts nested sensitive fields", () => {
  const result = sanitize({
    request: {
      headers: {
        authorization: "Bearer top-secret",
        "x-correlation-id": "corr-123",
      },
      body: {
        email: "user@example.com",
        cvv: "999",
      },
    },
  });

  assert.equal(result.request.headers.authorization, "[REDACTED]");
  assert.equal(result.request.headers["x-correlation-id"], "corr-123");
  assert.equal(result.request.body.email, "user@example.com");
  assert.equal(result.request.body.cvv, "[REDACTED]");
});
