FROM node:20-alpine AS builder
WORKDIR /app/services/cart-service
COPY services/cart-service/package*.json ./
RUN npm install --omit=dev

FROM node:20-alpine AS runtime
WORKDIR /app
COPY --from=builder /app/services/cart-service/node_modules ./services/cart-service/node_modules
COPY shared ./shared
COPY services/cart-service ./services/cart-service

USER node
WORKDIR /app/services/cart-service
EXPOSE 8003

HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://localhost:8003/health || exit 1

CMD ["node", "src/index.js"]
