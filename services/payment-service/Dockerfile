FROM node:20-alpine AS builder
WORKDIR /app/services/payment-service
COPY services/payment-service/package*.json ./
RUN npm install --omit=dev

FROM node:20-alpine AS runtime
WORKDIR /app
COPY --from=builder /app/services/payment-service/node_modules ./services/payment-service/node_modules
COPY shared ./shared
COPY services/payment-service ./services/payment-service

USER node
WORKDIR /app/services/payment-service
EXPOSE 8005

HEALTHCHECK --interval=15s --timeout=5s --start-period=15s --retries=3 \
    CMD wget -qO- http://localhost:8005/health || exit 1

CMD ["node", "src/index.js"]
