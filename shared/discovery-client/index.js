import os from "node:os";

const CONSUL_HOST = process.env.CONSUL_HOST || "consul";
const CONSUL_PORT = process.env.CONSUL_PORT || "8500";
const DISCOVERY_MODE = (process.env.DISCOVERY_MODE || "consul").toLowerCase();

function getConsulBaseUrl() {
  return `http://${CONSUL_HOST}:${CONSUL_PORT}`;
}

export async function registerService({
  name,
  port,
  host = process.env.SERVICE_HOST || name,
  healthPath = "/health",
  logger = console,
}) {
  if (DISCOVERY_MODE !== "consul") {
    logger.info?.(`Service discovery mode is '${DISCOVERY_MODE}', skipping Consul registration for ${name}`);
    return null;
  }

  const serviceId = `${name}-${os.hostname()}-${port}`;
  const payload = {
    ID: serviceId,
    Name: name,
    Address: host,
    Port: Number(port),
    Check: {
      HTTP: `http://${host}:${port}${healthPath}`,
      Interval: "10s",
      Timeout: "3s",
      DeregisterCriticalServiceAfter: "1m",
    },
  };

  try {
    const res = await fetch(`${getConsulBaseUrl()}/v1/agent/service/register`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(3000),
    });

    if (!res.ok) {
      throw new Error(`Consul returned HTTP ${res.status}`);
    }

    logger.info?.("Registered service with Consul", { serviceId, name, host, port: Number(port) });
    return serviceId;
  } catch (err) {
    logger.warn?.("Consul registration failed (continuing without discovery)", {
      service: name,
      error: err.message,
    });
    return null;
  }
}

export async function deregisterService(serviceId, logger = console) {
  if (!serviceId || DISCOVERY_MODE !== "consul") return;

  try {
    await fetch(`${getConsulBaseUrl()}/v1/agent/service/deregister/${encodeURIComponent(serviceId)}`, {
      method: "PUT",
      signal: AbortSignal.timeout(3000),
    });
    logger.info?.("Deregistered service from Consul", { serviceId });
  } catch (err) {
    logger.warn?.("Consul deregistration failed", { serviceId, error: err.message });
  }
}

export async function resolveService(serviceName, fallbackUrl) {
  if (DISCOVERY_MODE !== "consul") {
    return fallbackUrl;
  }

  try {
    const res = await fetch(
      `${getConsulBaseUrl()}/v1/health/service/${encodeURIComponent(serviceName)}?passing=true`,
      { signal: AbortSignal.timeout(2000) }
    );
    if (!res.ok) return fallbackUrl;

    const instances = await res.json();
    if (!Array.isArray(instances) || instances.length === 0) {
      return fallbackUrl;
    }

    const picked = instances[Math.floor(Math.random() * instances.length)];
    const address = picked.Service?.Address || picked.Node?.Address;
    const port = picked.Service?.Port;
    if (!address || !port) return fallbackUrl;

    return `http://${address}:${port}`;
  } catch {
    return fallbackUrl;
  }
}
