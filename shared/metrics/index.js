const DURATION_BUCKETS_MS = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000];

const requestCounters = new Map();
const durationHistograms = new Map();
let registeredService = "unknown";

function escapeLabelValue(value) {
  return String(value ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/\n/g, "\\n")
    .replace(/"/g, '\\"');
}

function formatLabels(labels) {
  const entries = Object.entries(labels)
    .map(([k, v]) => `${k}="${escapeLabelValue(v)}"`)
    .join(",");
  return entries ? `{${entries}}` : "";
}

function resolveRoute(req) {
  if (req.route && req.route.path) {
    const base = req.baseUrl || "";
    const routePath = typeof req.route.path === "string" ? req.route.path : String(req.route.path);
    return `${base}${routePath}` || "/";
  }
  const raw = req.originalUrl || req.url || "/";
  return raw.split("?")[0] || "/";
}

export function metricsMiddleware(serviceName = "service") {
  registeredService = serviceName;

  return function trackMetrics(req, res, next) {
    if (req.path === "/metrics") {
      return next();
    }

    const startNs = process.hrtime.bigint();

    res.on("finish", () => {
      const durationMs = Number(process.hrtime.bigint() - startNs) / 1e6;
      const method = (req.method || "GET").toUpperCase();
      const route = resolveRoute(req);
      const status = String(res.statusCode || 200);

      const counterKey = JSON.stringify([serviceName, method, route, status]);
      const counterEntry = requestCounters.get(counterKey);
      if (counterEntry) {
        counterEntry.value += 1;
      } else {
        requestCounters.set(counterKey, {
          labels: { service: serviceName, method, route, status },
          value: 1,
        });
      }

      const histKey = JSON.stringify([serviceName, method, route]);
      let hist = durationHistograms.get(histKey);
      if (!hist) {
        hist = {
          labels: { service: serviceName, method, route },
          buckets: new Array(DURATION_BUCKETS_MS.length).fill(0),
          sum: 0,
          count: 0,
        };
        durationHistograms.set(histKey, hist);
      }

      hist.sum += durationMs;
      hist.count += 1;
      for (let i = 0; i < DURATION_BUCKETS_MS.length; i += 1) {
        if (durationMs <= DURATION_BUCKETS_MS[i]) {
          hist.buckets[i] += 1;
        }
      }
    });

    return next();
  };
}

export function metricsHandler(_req, res) {
  const lines = [];

  lines.push("# HELP http_requests_total Total number of HTTP requests processed");
  lines.push("# TYPE http_requests_total counter");
  for (const { labels, value } of requestCounters.values()) {
    lines.push(`http_requests_total${formatLabels(labels)} ${value}`);
  }

  lines.push("# HELP http_request_duration_ms HTTP request duration in milliseconds");
  lines.push("# TYPE http_request_duration_ms histogram");
  for (const hist of durationHistograms.values()) {
    for (let i = 0; i < DURATION_BUCKETS_MS.length; i += 1) {
      const bucketLabels = { ...hist.labels, le: String(DURATION_BUCKETS_MS[i]) };
      lines.push(`http_request_duration_ms_bucket${formatLabels(bucketLabels)} ${hist.buckets[i]}`);
    }
    const infLabels = { ...hist.labels, le: "+Inf" };
    lines.push(`http_request_duration_ms_bucket${formatLabels(infLabels)} ${hist.count}`);
    lines.push(`http_request_duration_ms_sum${formatLabels(hist.labels)} ${hist.sum.toFixed(3)}`);
    lines.push(`http_request_duration_ms_count${formatLabels(hist.labels)} ${hist.count}`);
  }

  lines.push("# HELP process_uptime_seconds Process uptime in seconds");
  lines.push("# TYPE process_uptime_seconds gauge");
  lines.push(
    `process_uptime_seconds${formatLabels({ service: registeredService })} ${process.uptime().toFixed(3)}`
  );

  res.setHeader("Content-Type", "text/plain; version=0.0.4; charset=utf-8");
  res.status(200).send(`${lines.join("\n")}\n`);
}
