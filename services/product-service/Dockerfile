FROM node:20-alpine AS builder
WORKDIR /app/services/product-service
COPY services/product-service/package*.json ./
RUN npm install --omit=dev

FROM node:20-alpine AS runtime
WORKDIR /app
COPY --from=builder /app/services/product-service/node_modules ./services/product-service/node_modules
COPY shared ./shared
COPY contracts/proto ./contracts/proto
COPY services/product-service ./services/product-service

USER node
WORKDIR /app/services/product-service
EXPOSE 8002 50051

HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://localhost:8002/health || exit 1

CMD ["node", "src/index.js"]
