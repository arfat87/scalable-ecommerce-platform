const SENSITIVE_KEYS = new Set([
  "password",
  "token",
  "authorization",
  "jwt",
  "cardnumber",
  "cvv",
  "secret",
  "apikey",
  "accesstoken",
  "refreshtoken",
]);

export function sanitize(value) {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map((item) => sanitize(item));
  if (typeof value !== "object") return value;

  const clean = {};
  for (const [key, val] of Object.entries(value)) {
    if (SENSITIVE_KEYS.has(key.toLowerCase())) {
      clean[key] = "[REDACTED]";
    } else if (val && typeof val === "object") {
      clean[key] = sanitize(val);
    } else {
      clean[key] = val;
    }
  }
  return clean;
}

export function createLogger(serviceName) {
  const log = (level, message, meta = {}) => {
    const entry = {
      timestamp: new Date().toISOString(),
      level,
      service: serviceName,
      message,
      ...sanitize(meta),
    };
    process.stdout.write(`${JSON.stringify(entry)}\n`);
  };

  return {
    info: (msg, meta) => log("INFO", msg, meta),
    warn: (msg, meta) => log("WARN", msg, meta),
    error: (msg, meta) => log("ERROR", msg, meta),
  };
}
