import os from "node:os";

const CACHE_TTL_MS = 10_000;
const serviceCache = new Map();
const roundRobinIndex = new Map();

function getDiscoveryMode() {
  return (process.env.DISCOVERY_MODE || "consul").toLowerCase();
}

function getConsulBaseUrl() {
  const host = process.env.CONSUL_HOST || "consul";
  const port = process.env.CONSUL_PORT || "8500";
  return `http://${host}:${port}`;
}

export async function registerService({
  name,
  port,
  host,
  healthPath = "/health",
  logger = console,
}) {
  if (getDiscoveryMode() !== "consul") {
    logger.info?.(`Service discovery mode is '${getDiscoveryMode()}', skipping Consul registration for ${name}`);
    return { serviceId: null };
  }

  const numericPort = Number(port);
  const serviceId = `${name}-${os.hostname()}-${numericPort}`;
  const address = host || process.env.SERVICE_HOST || process.env.SERVICE_ADDRESS || name;
  const normalizedPath = healthPath.startsWith("/") ? healthPath : `/${healthPath}`;

  const payload = {
    ID: serviceId,
    Name: name,
    Address: address,
    Port: numericPort,
    Check: {
      HTTP: `http://${address}:${numericPort}${normalizedPath}`,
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

    logger.info?.("Registered service with Consul", { serviceId, name, host: address, port: numericPort });
    return { serviceId };
  } catch (err) {
    logger.warn?.("Consul registration failed (continuing without discovery)", {
      service: name,
      error: err.message,
    });
    return { serviceId: null };
  }
}

export async function deregisterService(serviceIdOrObj, logger = console) {
  const serviceId = typeof serviceIdOrObj === "string" ? serviceIdOrObj : serviceIdOrObj?.serviceId;
  if (!serviceId || getDiscoveryMode() !== "consul") return;

  try {
    const res = await fetch(
      `${getConsulBaseUrl()}/v1/agent/service/deregister/${encodeURIComponent(serviceId)}`,
      {
        method: "PUT",
        signal: AbortSignal.timeout(3000),
      }
    );
    if (!res.ok) {
      logger.warn?.(`Failed to deregister ${serviceId} from Consul: HTTP ${res.status}`);
      return;
    }
    logger.info?.("Deregistered service from Consul", { serviceId });
  } catch (err) {
    logger.warn?.("Consul deregistration failed", { serviceId, error: err.message });
  }
}

export async function discoverService(serviceName, fallbackUrl) {
  if (getDiscoveryMode() !== "consul") {
    return fallbackUrl;
  }

  const now = Date.now();
  const cached = serviceCache.get(serviceName);

  let instances = null;
  if (cached && now - cached.timestamp < CACHE_TTL_MS) {
    instances = cached.instances;
  } else {
    try {
      const res = await fetch(
        `${getConsulBaseUrl()}/v1/health/service/${encodeURIComponent(serviceName)}?passing=true`,
        {
          method: "GET",
          signal: AbortSignal.timeout(2000),
        }
      );

      if (res.ok) {
        const data = await res.json();
        instances = Array.isArray(data)
          ? data
              .map((entry) => {
                const svc = entry?.Service || {};
                const node = entry?.Node || {};
                const host = svc.Address || node.Address;
                const port = svc.Port;
                return host && port ? `http://${host}:${port}` : null;
              })
              .filter(Boolean)
          : [];
        serviceCache.set(serviceName, { instances, timestamp: now });
      }
    } catch {
      instances = null;
    }
  }

  if (!instances || instances.length === 0) {
    return fallbackUrl;
  }

  const nextIdx = (roundRobinIndex.get(serviceName) || 0) % instances.length;
  roundRobinIndex.set(serviceName, nextIdx + 1);
  return instances[nextIdx];
}

// Backwards-compatible alias for Dev 2 consumers
export const resolveService = discoverService;
