FROM node:20-alpine AS builder
WORKDIR /app/services/notification-service
COPY services/notification-service/package*.json ./
RUN npm install --omit=dev

FROM node:20-alpine AS runtime
WORKDIR /app
COPY --from=builder /app/services/notification-service/node_modules ./services/notification-service/node_modules
COPY shared ./shared
COPY services/notification-service ./services/notification-service

USER node
WORKDIR /app/services/notification-service
EXPOSE 8006

HEALTHCHECK --interval=15s --timeout=5s --start-period=15s --retries=3 \
    CMD wget -qO- http://localhost:8006/health || exit 1

CMD ["node", "src/index.js"]
