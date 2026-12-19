FROM node:20-alpine AS builder
WORKDIR /app/gateway
COPY gateway/package*.json ./
RUN npm install --omit=dev

FROM node:20-alpine AS runtime
WORKDIR /app
COPY --from=builder /app/gateway/node_modules ./gateway/node_modules
COPY shared ./shared
COPY gateway ./gateway

USER node
WORKDIR /app/gateway
EXPOSE 8000

HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://localhost:8000/health || exit 1

CMD ["node", "src/index.js"]
