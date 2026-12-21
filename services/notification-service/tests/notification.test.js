import test from "node:test";
import assert from "node:assert/strict";
import { buildNotificationMessage } from "../src/templates/emailTemplates.js";

test("buildNotificationMessage renders templates for all supported events", () => {
  const created = buildNotificationMessage("order.created", {
    correlationId: "corr-1",
    data: { orderId: 10, userId: 2, totalAmount: 1499, currency: "INR" },
  });
  assert.equal(created.level, "info");
  assert.match(created.subject, /Order #10 Confirmed/);

  const paid = buildNotificationMessage("payment.succeeded", {
    correlationId: "corr-2",
    data: { orderId: 10, paymentId: 5, amount: 1499 },
  });
  assert.equal(paid.level, "info");
  assert.match(paid.subject, /Payment Receipt/);

  const failed = buildNotificationMessage("payment.failed", {
    correlationId: "corr-3",
    data: { orderId: 10, reason: "Card declined" },
  });
  assert.equal(failed.level, "warn");
  assert.match(failed.body, /Card declined/);

  const shipped = buildNotificationMessage("order.shipped", {
    correlationId: "corr-4",
    data: { orderId: 10, userId: 2 },
  });
  assert.equal(shipped.level, "info");
  assert.match(shipped.subject, /Shipped/);

  assert.equal(buildNotificationMessage("unknown.event", {}), null);
});
