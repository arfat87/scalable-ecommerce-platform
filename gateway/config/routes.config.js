export const ROUTES = [
  {
    prefix: "/api/auth",
    serviceName: "auth-service",
    fallbackUrl: process.env.AUTH_SERVICE_URL || "http://auth-service:8001",
  },
  {
    prefix: "/api/products",
    serviceName: "product-service",
    fallbackUrl: process.env.PRODUCT_SERVICE_URL || "http://product-service:8002",
  },
  {
    prefix: "/api/cart",
    serviceName: "cart-service",
    fallbackUrl: process.env.CART_SERVICE_URL || "http://cart-service:8003",
  },
  {
    prefix: "/api/orders",
    serviceName: "order-service",
    fallbackUrl: process.env.ORDER_SERVICE_URL || "http://order-service:8004",
  },
  {
    prefix: "/api/payments",
    serviceName: "payment-service",
    fallbackUrl: process.env.PAYMENT_SERVICE_URL || "http://payment-service:8005",
  },
];

export const RATE_LIMIT = {
  windowSeconds: Number(process.env.RATE_LIMIT_WINDOW_SECONDS) || 60,
  maxRequests: Number(process.env.RATE_LIMIT_MAX_REQUESTS) || 100,
};

export const CIRCUIT_BREAKER = {
  failureThreshold: Number(process.env.CIRCUIT_BREAKER_THRESHOLD) || 5,
  resetTimeoutMs: Number(process.env.CIRCUIT_BREAKER_RESET_MS) || 15000,
};
