import test from "node:test";
import assert from "node:assert/strict";
import {
  processSandboxCharge,
  signWebhookPayload,
  verifyWebhookSignature,
} from "../src/gateways/sandboxGateway.js";

test("processSandboxCharge returns SUCCEEDED or FAILED deterministically", () => {
  const ok = processSandboxCharge({ amount: 1499.5, simulateFailure: false });
  assert.equal(ok.status, "SUCCEEDED");
  assert.equal(ok.amount, "1499.50");
  assert.match(ok.providerRef, /^sandbox_pay_[a-f0-9]{12}$/);

  const fail = processSandboxCharge({ amount: 200, simulateFailure: true });
  assert.equal(fail.status, "FAILED");
  assert.equal(fail.reason, "Sandbox payment declined");
});

test("verifyWebhookSignature validates HMAC-SHA256 signatures safely", () => {
  const secret = "test_secret_key";
  const payload = JSON.stringify({ providerRef: "sandbox_pay_123456abcdef", status: "SUCCEEDED" });
  const validSig = signWebhookPayload(payload, secret);

  assert.equal(verifyWebhookSignature(payload, validSig, secret), true);
  assert.equal(verifyWebhookSignature(payload, "invalid-signature", secret), false);
  assert.equal(verifyWebhookSignature(payload, validSig, "wrong_secret"), false);
});
