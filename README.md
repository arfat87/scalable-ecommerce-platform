# Scalable E-Commerce Microservices Platform

A 2-developer microservices e-commerce platform built with Node.js (Express), PostgreSQL, MongoDB, Redis, gRPC, RabbitMQ, Consul, Prometheus + Grafana, ELK Stack, Kubernetes (HPA + Ingress), and GitHub Actions CI/CD.

## Service & Port Map

| Service / Component | Owner | Port | Endpoint / UI |
| :--- | :--- | :--- | :--- |
| API Gateway | Dev 1 | `8000` | `http://localhost:8000/health` |
| Auth & User Service | Dev 1 | `8001` | `http://localhost:8001/health` |
| Product & Inventory Service | Dev 1 | `8002` / `50051` (gRPC) | `http://localhost:8002/health` |
| Cart Service | Dev 1 | `8003` | `http://localhost:8003/health` |
| Order Service | Dev 2 | `8004` | `http://localhost:8004/health`, `/metrics` |
| Payment Service | Dev 2 | `8005` | `http://localhost:8005/health`, `/metrics` |
| Notification Service | Dev 2 | `8006` | `http://localhost:8006/health`, `/metrics` |
| Consul UI | Dev 2 | `8500` | `http://localhost:8500` |
| RabbitMQ Management | Dev 2 | `15672` | `http://localhost:15672` |
| Prometheus | Dev 2 | `9090` | `http://localhost:9090` |
| Grafana | Dev 2 | `3000` | `http://localhost:3000` (`admin` / `admin123`) |
| Kibana | Dev 2 | `5601` | `http://localhost:5601` |

## Quick Start

```bash
# 1. Copy environment template
cp .env.example .env

# 2. Start core microservices + DBs + RabbitMQ + Consul
docker compose up -d --build

# 3. (Optional) Start Observability stack (Prometheus, Grafana, ELK)
docker compose -f docker-compose.yml -f docker-compose.observability.yml up -d
```

## Running Tests

```bash
node --test shared/logger/logger.test.js shared/metrics/metrics.test.js
NODE_ENV=test node --test services/order-service/tests/order.test.js
NODE_ENV=test node --test services/payment-service/tests/payment.test.js
NODE_ENV=test node --test services/notification-service/tests/notification.test.js
```

## Integrating Shared Metrics & Consul (For Dev 1 Services)

```js
import { createMetrics } from "../../../shared/metrics/index.js";
import { registerService, deregisterService } from "../../../shared/discovery-client/index.js";

const { metricsMiddleware, metricsHandler } = createMetrics("auth-service");
app.use(metricsMiddleware);
app.get("/metrics", metricsHandler);
```

## Git Workflow

- Protected branches: `main` and `develop`
- Feature branches: `dev1/<feature>` and `dev2/<feature>`
- Always raise a Pull Request into `develop` (and from `develop` to `main` for releases) after CI checks pass.
