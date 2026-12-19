const SENSITIVE_KEYS = new Set(["password", "token", "authorization", "jwt", "cardNumber"]);

function sanitize(obj = {}) {
  const clean = {};
  for (const [key, value] of Object.entries(obj)) {
    clean[key] = SENSITIVE_KEYS.has(key.toLowerCase()) ? "[REDACTED]" : value;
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
