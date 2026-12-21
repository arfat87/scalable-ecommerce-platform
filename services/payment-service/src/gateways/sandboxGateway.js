import crypto from "node:crypto";

export function processSandboxCharge({ amount, simulateFailure = false }) {
  const status = simulateFailure ? "FAILED" : "SUCCEEDED";
  const providerRef = `sandbox_pay_${crypto.randomBytes(6).toString("hex")}`;
  return {
    status,
    providerRef,
    amount: Number(amount).toFixed(2),
    reason: simulateFailure ? "Sandbox payment declined" : null,
  };
}

export function signWebhookPayload(rawPayload, secret) {
  return crypto.createHmac("sha256", secret).update(rawPayload).digest("hex");
}

export function verifyWebhookSignature(rawPayload, signature, secret) {
  if (!signature || !secret) return false;
  const expected = signWebhookPayload(rawPayload, secret);
  const sigBuf = Buffer.from(String(signature));
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}
