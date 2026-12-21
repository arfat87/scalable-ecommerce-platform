import test from "node:test";
import assert from "node:assert/strict";
import { createMetrics } from "./index.js";

test("createMetrics records RED counters and histogram buckets in Prometheus format", () => {
  const metrics = createMetrics("order-service");
  metrics.observe("POST", "/", 201, 0.042);
  metrics.observe("GET", "/:id", 500, 0.35);

  const output = metrics.formatMetrics();
  assert.match(output, /http_requests_total\{service="order-service",method="POST",route="\/",status_code="201"\} 1/);
  assert.match(output, /http_requests_total\{service="order-service",method="GET",route="\/:id",status_code="500"\} 1/);
  assert.match(output, /http_request_duration_seconds_bucket\{service="order-service",method="POST",route="\/",le="0\.05"\} 1/);
  assert.match(output, /process_resident_memory_bytes\{service="order-service"\}/);
});
