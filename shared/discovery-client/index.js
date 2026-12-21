import os from "node:os";

const CACHE_TTL_MS = 10_000;
const serviceCache = new Map();
const roundRobinIndex = new Map();

function getConsulBaseUrl() {
  const host = process.env.CONSUL_HOST || "consul";
  const port = process.env.CONSUL_PORT || "8500";
  return `http://${host}:${port}`;
}

export async function registerService({ name, port, healthPath = "/health" }) {
  const numericPort = Number(port);
  const serviceId = `${name}-${os.hostname()}-${numericPort}`;
  const address = process.env.SERVICE_HOST || process.env.SERVICE_ADDRESS || name;
  const normalizedPath = healthPath.startsWith("/") ? healthPath : `/${healthPath}`;

  const payload = {
    ID: serviceId,
    Name: name,
    Address: address,
    Port: numericPort,
    Check: {
      HTTP: `http://${address}:${numericPort}${normalizedPath}`,
      Interval: "15s",
      Timeout: "5s",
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
      console.warn(
        `[discovery-client] Failed to register ${serviceId} with Consul: HTTP ${res.status}`
      );
    }
  } catch (err) {
    console.warn(
      `[discovery-client] Consul unreachable while registering ${serviceId}: ${err.message}`
    );
  }

  return { serviceId };
}

export async function deregisterService(serviceId) {
  if (!serviceId) {
    return;
  }

  try {
    const res = await fetch(
      `${getConsulBaseUrl()}/v1/agent/service/deregister/${encodeURIComponent(serviceId)}`,
      {
        method: "PUT",
        signal: AbortSignal.timeout(3000),
      }
    );

    if (!res.ok) {
      console.warn(
        `[discovery-client] Failed to deregister ${serviceId} from Consul: HTTP ${res.status}`
      );
    }
  } catch (err) {
    console.warn(
      `[discovery-client] Consul unreachable while deregistering ${serviceId}: ${err.message}`
    );
  }
}

export async function discoverService(serviceName, fallbackUrl) {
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
    } catch (_err) {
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
