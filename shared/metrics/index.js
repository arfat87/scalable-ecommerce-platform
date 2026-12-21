const DEFAULT_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5];

function escapeLabel(value) {
  return String(value ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/\n/g, "\\n")
    .replace(/"/g, '\\"');
}

function normalizeRoute(req) {
  if (req.route?.path) {
    const routePath = typeof req.route.path === "string" ? req.route.path : String(req.route.path);
    return `${req.baseUrl || ""}${routePath}` || "/";
  }
  const cleanPath = (req.originalUrl || req.path || "/").split("?")[0] || "/";
  return cleanPath.replace(/\/\d+/g, "/:id");
}

export function createMetrics(serviceName = "service") {
  const requestCounts = new Map();
  const durationHistograms = new Map();

  function observe(method, route, statusCode, durationSeconds) {
    const countKey = `${method}|${route}|${statusCode}`;
    requestCounts.set(countKey, (requestCounts.get(countKey) || 0) + 1);

    const histKey = `${method}|${route}`;
    let hist = durationHistograms.get(histKey);
    if (!hist) {
      hist = {
        buckets: new Array(DEFAULT_BUCKETS.length).fill(0),
        sum: 0,
        count: 0,
      };
      durationHistograms.set(histKey, hist);
    }
    hist.sum += durationSeconds;
    hist.count += 1;
    for (let i = 0; i < DEFAULT_BUCKETS.length; i++) {
      if (durationSeconds <= DEFAULT_BUCKETS[i]) {
        hist.buckets[i] += 1;
      }
    }
  }

  function middleware(req, res, next) {
    if (req.path === "/metrics") return next();
    const start = process.hrtime.bigint();
    res.on("finish", () => {
      const durationSeconds = Number(process.hrtime.bigint() - start) / 1e9;
      observe((req.method || "GET").toUpperCase(), normalizeRoute(req), res.statusCode || 200, durationSeconds);
    });
    next();
  }

  function formatMetrics() {
    const lines = [];
    const svc = escapeLabel(serviceName);

    lines.push("# HELP http_requests_total Total number of HTTP requests");
    lines.push("# TYPE http_requests_total counter");
    for (const [key, count] of requestCounts.entries()) {
      const [method, route, status] = key.split("|");
      lines.push(
        `http_requests_total{service="${svc}",method="${escapeLabel(method)}",route="${escapeLabel(route)}",status_code="${escapeLabel(status)}"} ${count}`
      );
    }

    lines.push("# HELP http_request_duration_seconds HTTP request duration in seconds");
    lines.push("# TYPE http_request_duration_seconds histogram");
    for (const [key, hist] of durationHistograms.entries()) {
      const [method, route] = key.split("|");
      const baseLabels = `service="${svc}",method="${escapeLabel(method)}",route="${escapeLabel(route)}"`;
      for (let i = 0; i < DEFAULT_BUCKETS.length; i++) {
        lines.push(`http_request_duration_seconds_bucket{${baseLabels},le="${DEFAULT_BUCKETS[i]}"} ${hist.buckets[i]}`);
      }
      lines.push(`http_request_duration_seconds_bucket{${baseLabels},le="+Inf"} ${hist.count}`);
      lines.push(`http_request_duration_seconds_sum{${baseLabels}} ${hist.sum.toFixed(6)}`);
      lines.push(`http_request_duration_seconds_count{${baseLabels}} ${hist.count}`);
    }

    const mem = process.memoryUsage();
    lines.push("# HELP process_resident_memory_bytes Resident memory size in bytes");
    lines.push("# TYPE process_resident_memory_bytes gauge");
    lines.push(`process_resident_memory_bytes{service="${svc}"} ${mem.rss}`);

    lines.push("# HELP process_heap_used_bytes Node.js heap used in bytes");
    lines.push("# TYPE process_heap_used_bytes gauge");
    lines.push(`process_heap_used_bytes{service="${svc}"} ${mem.heapUsed}`);

    lines.push("# HELP process_uptime_seconds Process uptime in seconds");
    lines.push("# TYPE process_uptime_seconds gauge");
    lines.push(`process_uptime_seconds{service="${svc}"} ${process.uptime().toFixed(2)}`);

    return `${lines.join("\n")}\n`;
  }

  function handler(_req, res) {
    res.setHeader("Content-Type", "text/plain; version=0.0.4; charset=utf-8");
    res.status(200).send(formatMetrics());
  }

  return { metricsMiddleware: middleware, metricsHandler: handler, formatMetrics, observe };
}

// Top-level helpers for Dev 1 services (`app.use(metricsMiddleware("auth-service")); app.get("/metrics", metricsHandler)`)
let defaultInstance = createMetrics("service");

export function metricsMiddleware(serviceName = "service") {
  defaultInstance = createMetrics(serviceName);
  return defaultInstance.metricsMiddleware;
}

export function metricsHandler(req, res) {
  return defaultInstance.metricsHandler(req, res);
}
