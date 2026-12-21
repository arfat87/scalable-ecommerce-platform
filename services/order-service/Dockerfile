FROM node:20-alpine AS builder
WORKDIR /app/services/order-service
COPY services/order-service/package*.json ./
RUN npm install --omit=dev

FROM node:20-alpine AS runtime
WORKDIR /app
COPY --from=builder /app/services/order-service/node_modules ./services/order-service/node_modules
COPY shared ./shared
COPY contracts/proto ./contracts/proto
COPY services/order-service ./services/order-service

USER node
WORKDIR /app/services/order-service
EXPOSE 8004

HEALTHCHECK --interval=15s --timeout=5s --start-period=15s --retries=3 \
    CMD wget -qO- http://localhost:8004/health || exit 1

CMD ["node", "src/index.js"]
