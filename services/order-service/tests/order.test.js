import test from "node:test";
import assert from "node:assert/strict";

process.env.NODE_ENV = "test";
const { validateOrderItems, canTransitionStatus } = await import("../src/index.js");

test("validateOrderItems calculates total and accepts zero unitPrice items", () => {
  const total = validateOrderItems([
    { productId: "prod-1", quantity: 2, unitPrice: 499.5 },
    { productId: "promo-free", quantity: 1, unitPrice: 0 },
  ]);
  assert.equal(total, 999);
});

test("validateOrderItems rejects empty items or invalid quantities/prices", () => {
  assert.throws(() => validateOrderItems([]), { errorCode: "VALIDATION_ERROR" });
  assert.throws(
    () => validateOrderItems([{ productId: "prod-1", quantity: 0, unitPrice: 100 }]),
    { errorCode: "INVALID_ITEM" }
  );
  assert.throws(
    () => validateOrderItems([{ productId: "prod-1", quantity: 1, unitPrice: -5 }]),
    { errorCode: "INVALID_ITEM" }
  );
});

test("canTransitionStatus enforces order lifecycle state machine", () => {
  assert.equal(canTransitionStatus("PENDING", "PAID"), true);
  assert.equal(canTransitionStatus("PENDING", "CANCELLED"), true);
  assert.equal(canTransitionStatus("PENDING", "SHIPPED"), false);
  assert.equal(canTransitionStatus("PAID", "SHIPPED"), true);
  assert.equal(canTransitionStatus("SHIPPED", "DELIVERED"), true);
  assert.equal(canTransitionStatus("DELIVERED", "CANCELLED"), false);
  assert.equal(canTransitionStatus("CANCELLED", "PAID"), false);
});
