<div align="center">

<img src="docs/images/hero-banner.jpg" alt="Scalable E-Commerce Microservices Platform Banner" width="100%" />

<br />

# Scalable E-Commerce Microservices Platform

**Production-grade, cloud-native e-commerce platform architected with 6 Polyglot-Ready Microservices, API Gateway, gRPC Inventory Locking, RabbitMQ Saga Orchestration, Consul Service Discovery, Prometheus + Grafana + ELK Observability, Kubernetes HPA, and Path-Based CI/CD.**

<p align="center">
  <a href="https://github.com/arfat87/scalable-ecommerce-platform/actions/workflows/ci-cd.yml">
    <img src="https://github.com/arfat87/scalable-ecommerce-platform/actions/workflows/ci-cd.yml/badge.svg" alt="CI/CD Pipeline" />
  </a>
  <img src="https://img.shields.io/badge/Node.js-20_LTS-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js 20" />
  <img src="https://img.shields.io/badge/React-Vite_%2B_Tailwind-61DAFB?style=flat-square&logo=react&logoColor=black" alt="React Vite Tailwind" />
  <img src="https://img.shields.io/badge/gRPC-Inventory_Locking-244C5A?style=flat-square&logo=grpc&logoColor=white" alt="gRPC" />
  <img src="https://img.shields.io/badge/RabbitMQ-Saga_Events-FF6600?style=flat-square&logo=rabbitmq&logoColor=white" alt="RabbitMQ" />
  <img src="https://img.shields.io/badge/Consul-Service_Discovery-F24C53?style=flat-square&logo=consul&logoColor=white" alt="Consul" />
  <img src="https://img.shields.io/badge/Docker-Compose-2496ED?style=flat-square&logo=docker&logoColor=white" alt="Docker" />
  <img src="https://img.shields.io/badge/Kubernetes-HPA_%2B_Ingress-326CE5?style=flat-square&logo=kubernetes&logoColor=white" alt="Kubernetes" />
  <img src="https://img.shields.io/badge/Observability-Prometheus_%2B_Grafana_%2B_ELK-E6522C?style=flat-square&logo=prometheus&logoColor=white" alt="Observability" />
</p>

<p align="center">
  <a href="docs/PROJECT_GUIDE.md">📖 Plain-English Guide</a> •
  <a href="#-system-architecture">Architecture</a> •
  <a href="#-key-engineering-highlights">Highlights</a> •
  <a href="#-service--port-map">Services & Ports</a> •
  <a href="#-quick-start">Quick Start</a> •
  <a href="#-observability--monitoring">Observability</a> •
  <a href="#-kubernetes--cicd">Kubernetes & CI/CD</a> •
  <a href="#-api-contracts">API Contracts</a>
</p>

</div>

---

## 📌 Overview

> Based on the roadmap.sh project challenge: https://roadmap.sh/projects/scalable-ecommerce-platform

This monorepo implements a **scalable, fault-tolerant e-commerce platform** designed around clean domain boundaries and the **Database-per-Service** pattern. Every external request enters through a hardened **API Gateway** (JWT Auth, Redis Rate Limiting, Circuit Breakers, Correlation ID injection, and dynamic Consul routing), while internal checkout transactions coordinate real-time **gRPC stock reservation** and **RabbitMQ Saga choreography** with automatic compensating rollbacks on payment failure.

---

## 🏗️ System Architecture

<div align="center">
  <img src="docs/images/architecture-diagram.jpg" alt="Microservices System Architecture" width="100%" />
</div>

### End-to-End Checkout, gRPC Locking & Saga Rollback Flow

```mermaid
sequenceDiagram
    autonumber
    actor Customer
    participant GW as API Gateway (:8000)
    participant ORD as Order Service (:8004)
    participant PROD as Product Service (gRPC :50051)
    participant PAY as Payment Service (:8005)
    participant MQ as RabbitMQ (ecom.events)
    participant CART as Cart Service (:8003)
    participant NOTIF as Notification Worker (:8006)

    Customer->>GW: POST /api/orders (JWT + Idempotency-Key)
    GW->>ORD: Forward with X-User-Id, X-User-Role, X-Correlation-ID
    ORD->>PROD: gRPC CheckStock & ReserveStock (2.5s timeout)
    PROD-->>ORD: Stock Reserved (MongoDB atomic $inc + Redis invalidate)
    ORD->>MQ: Publish order.created
    ORD-->>Customer: 201 Created (status: PENDING)

    Customer->>GW: POST /api/payments/pay (Idempotency-Key)
    GW->>PAY: Process sandbox charge (idempotent)
    alt Payment Succeeded
        PAY->>MQ: Publish payment.succeeded
        MQ-->>ORD: Update Order status -> PAID
        MQ-->>CART: Auto-clear user cart in Redis
        MQ-->>NOTIF: Send payment receipt notification
    else Payment Failed
        PAY->>MQ: Publish payment.failed
        MQ-->>ORD: Update Order status -> CANCELLED (idempotent)
        MQ-->>PROD: Release reserved stock (exact once)
        MQ-->>NOTIF: Send failure alert notification
    end
```

---

## ✨ Key Engineering Highlights

| Capability | Implementation Details |
| :--- | :--- |
| **Strict Database-per-Service** | PostgreSQL (`auth_db`, `order_db`, `payment_db`), MongoDB (`product_db`), and Redis (Cart, Catalog Cache, Rate Limiting) — zero cross-service DB queries. |
| **Zero-Double-Charge Idempotency** | `Idempotency-Key` enforcement with unique DB constraints and `23505` concurrency race-condition recovery in both `order-service` and `payment-service`. |
| **Real gRPC Inventory Locking** | Protobuf contract ([inventory.proto](contracts/proto/inventory.proto)) connecting `order-service` ↔ `product-service` (`CheckStock`, `ReserveStock`, `ReleaseStock`) with strict 2.5s deadlines. |
| **Fault-Tolerant Saga & DLQ** | RabbitMQ topic exchange (`ecom.events`) with automatic reconnect, idempotent `PENDING → PAID / CANCELLED` state transitions, retry policy (`x-retry-count`), and Dead Letter Queue (`notification_dlq`). |
| **Dynamic Service Discovery** | Shared Consul client ([shared/discovery-client](shared/discovery-client/index.js)) with health checks, round-robin caching, auto-deregistration, and `DISCOVERY_MODE=consul \| dns` toggle for Kubernetes. |
| **Full RED Observability** | Zero-dependency Prometheus RED metrics ([shared/metrics](shared/metrics/index.js)), 3 live alert rules (`ServiceDown`, `High5xxErrorRate`, `HighP95Latency`), auto-provisioned Grafana dashboard, and ELK centralized JSON log tracing via `X-Correlation-ID`. |
| **Production K8s & Path-Based CI/CD** | Multi-stage non-root (`USER node`) Alpine Dockerfiles, K8s Deployments with readiness/liveness probes, zero-downtime `RollingUpdate` (`maxUnavailable: 0`), NGINX Ingress, HPA (`2 → 6` replicas), and GitHub Actions SHA-tagged builds + rollback workflow. |

---

## 🗺️ Service & Port Map

| Service / Component | Owner | Port(s) | Health / Dashboard URL | Datastore / Role |
| :--- | :---: | :---: | :--- | :--- |
| **Storefront & Admin UI** | Dev 1 | `3001` | http://localhost:3001 | React + Vite + Tailwind (Nginx) |
| **API Gateway** | Dev 1 | `8000` | http://localhost:8000/health | Redis Rate Limit, JWT, Circuit Breaker |
| **Auth & User Service** | Dev 1 | `8001` | http://localhost:8001/health | PostgreSQL (`auth_db`) — JWT & RBAC |
| **Product & Inventory Service** | Dev 1 | `8002`, `50051` | http://localhost:8002/health | MongoDB (`product_db`) + Redis + gRPC |
| **Cart Service** | Dev 1 | `8003` | http://localhost:8003/health | Redis (User/Guest TTL + Auto-Clear) |
| **Order Service** | Dev 2 | `8004` | http://localhost:8004/health | PostgreSQL (`order_db`) — Saga + gRPC Client |
| **Payment Service** | Dev 2 | `8005` | http://localhost:8005/health | PostgreSQL (`payment_db`) — Idempotency + HMAC Webhooks |
| **Notification Worker** | Dev 2 | `8006` | http://localhost:8006/health | RabbitMQ Consumer + Retries + DLQ |
| **Consul UI** | Dev 2 | `8500` | http://localhost:8500 | Service Discovery & Health Registry |
| **RabbitMQ Management** | Dev 2 | `5672`, `15672` | http://localhost:15672 | Event Bus (`guest` / `guest`) |
| **Prometheus** | Dev 2 | `9090` | http://localhost:9090/targets | Metrics Scraping & Alert Rules |
| **Grafana** | Dev 2 | `3000` | http://localhost:3000 | RED Overview Dashboard (`admin` / `admin123`) |
| **Kibana (ELK)** | Dev 2 | `5601` | http://localhost:5601 | Centralized JSON Log Analytics |

---

## 🚀 Quick Start

### Prerequisites
- **Docker Desktop** (with Docker Compose v2)
- **Node.js 20+** (for running local unit tests)
- *(Optional)* `kubectl` + Minikube/Kind for local Kubernetes testing

### 1. Clone & Configure Environment
```bash
git clone https://github.com/arfat87/scalable-ecommerce-platform.git
cd scalable-ecommerce-platform
cp .env.example .env
```

### 2. Boot the Full Platform (All 6 Microservices + Gateway + Frontend + Infra)
```bash
docker compose up -d --build
```
Once healthy, open:
- **Storefront & Admin UI:** http://localhost:3001
- **Consul Service Registry:** http://localhost:8500 (verify all 7 services are green)
- **RabbitMQ Console:** http://localhost:15672 (`guest` / `guest`)

### 3. Boot Observability Stack (Prometheus, Grafana & ELK)
Kept in a separate Compose file (`docker-compose.observability.yml`) so local development machines stay lightweight:
```bash
# Start Prometheus + Grafana only (low RAM)
docker compose -f docker-compose.yml -f docker-compose.observability.yml up -d prometheus grafana

# Or start complete Observability + ELK stack (Elasticsearch capped at 512MB)
docker compose -f docker-compose.yml -f docker-compose.observability.yml up -d
```

### 4. Useful `Makefile` Shortcuts
| Command | Action |
| :--- | :--- |
| `make up` | Build and start core microservices + DBs + broker + frontend |
| `make down` | Stop and remove core containers |
| `make obs-up` | Start core stack + Prometheus, Grafana & ELK |
| `make obs-down` | Stop core + observability stack |
| `make logs` | Tail live structured JSON logs across containers |
| `make test` | Run shared & Dev 2 unit test suites |
| `make k8s-validate` | Dry-run validate all Kubernetes YAML manifests |

---

## 📊 Observability & Monitoring

1. **Prometheus (`http://localhost:9090`):**
   - Scrapes `/metrics` across all 7 microservices every `15s`.
   - Evaluates 3 alert rules in [alert-rules.yml](infra/monitoring/prometheus/alert-rules.yml):
     - `ServiceDown` — any core service unreachable for `> 1m`
     - `High5xxErrorRate` — 5xx error ratio `> 5%` over `5m`
     - `HighP95Latency` — p95 latency `> 1s` over `5m`
2. **Grafana (`http://localhost:3000`):**
   - Auto-provisioned with the Prometheus datasource and **E-Commerce Platform → Scalable E-Commerce Microservices — RED Overview** dashboard (Services UP, RPS, 5xx %, p95 Latency, Resident Memory).
3. **Centralized Logging — ELK (`http://localhost:5601`):**
   - Every service emits structured JSON logs with automatic secret redaction (`password`, `token`, `authorization`, `jwt`, `cardNumber`, `cvv`, nested keys) via [shared/logger](shared/logger/index.js).
   - Filebeat ships container stdout logs through Logstash ([logstash.conf](infra/logging/logstash/pipeline/logstash.conf)) into Elasticsearch (`ecom-logs-YYYY.MM.DD`), searchable end-to-end by `correlation_id`.

---

## 🧪 Running Tests

All backend services and shared modules use Node's built-in `node --test` runner:

```bash
# Shared modules (logger redaction + Prometheus metrics)
node --test shared/logger/logger.test.js shared/metrics/metrics.test.js

# Run unit tests for any microservice
cd services/order-service && NODE_ENV=test npm test
cd services/payment-service && NODE_ENV=test npm test
cd services/notification-service && NODE_ENV=test npm test
cd services/auth-service && NODE_ENV=test npm test
cd services/product-service && NODE_ENV=test npm test
cd services/cart-service && NODE_ENV=test npm test
cd gateway && NODE_ENV=test npm test
```

---

## ☸️ Kubernetes & CI/CD

### Kubernetes Production Manifests (`deploy/k8s/`)
- **Namespace & Config:** [namespace.yaml](deploy/k8s/namespace.yaml), [app-config.yaml](deploy/k8s/configmaps/app-config.yaml) (`DISCOVERY_MODE=dns`), and [app-secrets.example.yaml](deploy/k8s/secrets/app-secrets.example.yaml) (template only — real secrets never committed).
- **Zero-Downtime Deployments:** All 8 workloads (`api-gateway`, `auth-service`, `product-service`, `cart-service`, `order-service`, `payment-service`, `notification-service`, `frontend`) configured with CPU/memory requests & limits, `/health` readiness + liveness probes, and `maxUnavailable: 0, maxSurge: 1`.
- **Ingress & Auto-Scaling:** [nginx-ingress.yaml](deploy/k8s/ingress/nginx-ingress.yaml) (`/api` → Gateway, `/` → Frontend) and [autoscalers.yaml](deploy/k8s/hpa/autoscalers.yaml) scaling `api-gateway`, `product-service`, `order-service`, and `payment-service` from **2 → 6 replicas** at 70% CPU utilization.

```bash
# Create real secret from production env file (never commit!)
kubectl create secret generic ecom-secrets -n ecommerce --from-env-file=.env.prod

# Apply manifests
kubectl apply -f deploy/k8s/namespace.yaml
kubectl apply -R -f deploy/k8s/configmaps/ -f deploy/k8s/deployments/ -f deploy/k8s/ingress/ -f deploy/k8s/hpa/
```

### Automated GitHub Actions CI/CD ([ci-cd.yml](.github/workflows/ci-cd.yml))
- **Path-Based Change Detection:** Only tests and builds services touched in a PR (`dorny/paths-filter`).
- **Fail-Fast Validation:** Syntax check → Unit tests across all 7 services + shared modules → `npm audit` security check → Docker Compose & K8s YAML validation.
- **Immutable Image Tagging:** Builds multi-stage Docker images tagged with `${{ github.sha }}` (never `:latest`) and pushes to GitHub Container Registry (`ghcr.io`) on `main`.
- **Automated Rollout & One-Click Rollback:** Rolling K8s deploy stage plus manual `workflow_dispatch` rollback job (`kubectl rollout undo`).

---

## 📄 API Contracts

All REST, gRPC, and async event contracts live under [`contracts/`](contracts/):

| Type | Contract File | Description |
| :--- | :--- | :--- |
| **OpenAPI 3.0** | [auth-service.yaml](contracts/openapi/auth-service.yaml) | Registration, JWT/Refresh, Profile & Address Book CRUD |
| **OpenAPI 3.0** | [product-service.yaml](contracts/openapi/product-service.yaml) | Catalog CRUD (Admin RBAC), Search, Filters & Pagination |
| **OpenAPI 3.0** | [cart-service.yaml](contracts/openapi/cart-service.yaml) | Guest & Authenticated Redis Shopping Cart |
| **OpenAPI 3.0** | [order-service.yaml](contracts/openapi/order-service.yaml) | Idempotent Order Creation, History & Admin Lifecycle Transitions |
| **OpenAPI 3.0** | [payment-service.yaml](contracts/openapi/payment-service.yaml) | Idempotent Sandbox Payments & HMAC-SHA256 Webhooks |
| **gRPC Protobuf** | [inventory.proto](contracts/proto/inventory.proto) | `CheckStock`, `ReserveStock`, `ReleaseStock` RPC definitions |
| **Async Events** | [event-schemas.json](contracts/events/event-schemas.json) | `order.created`, `payment.succeeded`, `payment.failed` payloads |

---

## 📁 Monorepo Structure

```text
scalable-ecommerce-platform/
├── .github/workflows/ci-cd.yml          # Path-based CI/CD + GHCR + K8s deploy/rollback
├── docker-compose.yml                   # Full-stack local orchestration (13 services)
├── docker-compose.observability.yml     # Prometheus, Grafana & ELK Stack
├── Makefile                             # Developer shortcuts
├── contracts/                           # OpenAPI specs, gRPC proto & event JSON schemas
├── shared/                              # Shared logger, Prometheus metrics, Consul client, errors
├── frontend/                            # React + Vite + Tailwind Storefront & Admin UI
├── gateway/                             # API Gateway (Consul routing, JWT, Rate Limit, Circuit Breaker)
├── services/
│   ├── auth-service/                    # [Dev 1] Auth, Users, Addresses (PostgreSQL)
│   ├── product-service/                 # [Dev 1] Catalog, Cache, gRPC Inventory (MongoDB + Redis)
│   ├── cart-service/                    # [Dev 1] Shopping Cart + Auto-Clear Consumer (Redis)
│   ├── order-service/                   # [Dev 2] Order Saga Orchestrator + gRPC Client (PostgreSQL)
│   ├── payment-service/                 # [Dev 2] Idempotent Payments + Webhooks (PostgreSQL)
│   └── notification-service/            # [Dev 2] Async Worker + Retry Policy + DLQ (RabbitMQ)
├── infra/                               # Consul, Prometheus, Grafana & ELK configs + DB init SQL
├── deploy/k8s/                          # Kubernetes Namespace, ConfigMaps, Deployments, Ingress, HPA
└── docs/images/                         # Architecture visuals & README assets
```

---

## 👥 Team & Git Workflow

Built as a parallel 2-developer microservices platform:
- **Developer 1 (Core Commerce, Gateway & Client Lead):** `auth-service`, `product-service`, `cart-service`, `api-gateway`, `frontend`, OpenAPI & Proto contracts.
- **Developer 2 (Transactions, Infra, Observability & DevOps Lead):** `order-service`, `payment-service`, `notification-service`, Docker Compose, Consul, RabbitMQ Saga, Prometheus + Grafana, ELK Stack, Kubernetes HPA & CI/CD.

**Branching Convention:**
- `main` — production-ready releases
- `develop` — active integration branch
- `dev1/<feature>` & `dev2/<feature>` — scoped feature branches merged via reviewed Pull Requests
