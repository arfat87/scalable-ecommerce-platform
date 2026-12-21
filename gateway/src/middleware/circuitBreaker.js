import { CIRCUIT_BREAKER } from "../../config/routes.config.js";

export class CircuitBreaker {
  constructor(serviceName, options = {}) {
    this.serviceName = serviceName;
    this.failureThreshold = options.failureThreshold ?? CIRCUIT_BREAKER.failureThreshold;
    this.resetTimeoutMs = options.resetTimeoutMs ?? CIRCUIT_BREAKER.resetTimeoutMs;
    this.now = options.now ?? (() => Date.now());

    this.state = "CLOSED";
    this.failureCount = 0;
    this.openedAt = null;
  }

  canExecute() {
    if (this.state === "CLOSED") {
      return true;
    }

    if (this.state === "OPEN") {
      if (this.now() - this.openedAt >= this.resetTimeoutMs) {
        this.state = "HALF_OPEN";
        return true;
      }
      return false;
    }

    // HALF_OPEN: allow probe request through
    return true;
  }

  recordSuccess() {
    this.failureCount = 0;
    this.state = "CLOSED";
    this.openedAt = null;
  }

  recordFailure() {
    this.failureCount += 1;
    if (this.state === "HALF_OPEN" || this.failureCount >= this.failureThreshold) {
      this.state = "OPEN";
      this.openedAt = this.now();
    }
  }

  middleware() {
    return (req, res, next) => {
      if (!this.canExecute()) {
        return res.status(503).json({
          errorCode: "SERVICE_CIRCUIT_OPEN",
          message: `Service ${this.serviceName} is temporarily unavailable (circuit open)`,
          correlationId: req.headers["x-correlation-id"] || null,
        });
      }
      next();
    };
  }
}

export function createCircuitBreaker(serviceName, options) {
  return new CircuitBreaker(serviceName, options);
}
