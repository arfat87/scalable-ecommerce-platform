.PHONY: up down logs obs-up obs-down test k8s-validate

up:
	docker compose up -d --build

down:
	docker compose down

logs:
	docker compose logs -f --tail=100

obs-up:
	docker compose -f docker-compose.yml -f docker-compose.observability.yml up -d

obs-down:
	docker compose -f docker-compose.yml -f docker-compose.observability.yml down

test:
	node --test shared/logger/logger.test.js shared/metrics/metrics.test.js
	NODE_ENV=test node --test services/order-service/tests/order.test.js
	NODE_ENV=test node --test services/payment-service/tests/payment.test.js
	NODE_ENV=test node --test services/notification-service/tests/notification.test.js

k8s-validate:
	kubectl apply --dry-run=client -f deploy/k8s/namespace.yaml
	kubectl apply --dry-run=client -R -f deploy/k8s/
