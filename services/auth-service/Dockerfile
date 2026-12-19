FROM node:20-alpine AS builder
WORKDIR /app/services/auth-service
COPY services/auth-service/package*.json ./
RUN npm install --omit=dev

FROM node:20-alpine AS runtime
WORKDIR /app
COPY --from=builder /app/services/auth-service/node_modules ./services/auth-service/node_modules
COPY shared ./shared
COPY services/auth-service ./services/auth-service

USER node
WORKDIR /app/services/auth-service
EXPOSE 8001

HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://localhost:8001/health || exit 1

CMD ["node", "src/index.js"]
