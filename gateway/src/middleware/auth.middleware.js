import jwt from "jsonwebtoken";
import { AppError } from "../../../shared/errors/index.js";

const PUBLIC_ROUTES = [
  { method: "GET", path: "/health" },
  { method: "GET", path: "/metrics" },
  { method: "GET", path: "/api/auth/health" },
  { method: "POST", path: "/api/auth/register" },
  { method: "POST", path: "/api/auth/login" },
  { method: "POST", path: "/api/auth/refresh" },
  { method: "POST", path: "/api/auth/logout" },
  { method: "GET", path: "/api/products" },
];

function isPublic(req) {
  return PUBLIC_ROUTES.some(
    (route) => route.method === req.method && (req.path === route.path || req.path.startsWith(`${route.path}/`))
  );
}

function isCartRoute(req) {
  return req.path === "/api/cart" || req.path.startsWith("/api/cart/");
}

export function jwtAuthMiddleware(req, _res, next) {
  // Strip any client-spoofed internal identity headers
  delete req.headers["x-user-id"];
  delete req.headers["x-user-role"];

  if (isPublic(req)) {
    return next();
  }

  const authHeader = req.headers.authorization;

  // Cart routes allow either an authenticated JWT or a guest cart identifier (x-guest-id)
  if (isCartRoute(req) && !authHeader) {
    const guestId = req.headers["x-guest-id"];
    if (typeof guestId === "string" && guestId.trim().length > 0) {
      return next();
    }
    return next(new AppError(401, "UNAUTHORIZED", "Missing Authorization header or x-guest-id header"));
  }

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return next(new AppError(401, "UNAUTHORIZED", "Missing or malformed Authorization header"));
  }

  const token = authHeader.slice(7);
  const accessSecret = process.env.JWT_ACCESS_SECRET || "dev_access_secret";
  try {
    const decoded = jwt.verify(token, accessSecret);
    req.headers["x-user-id"] = String(decoded.userId);
    req.headers["x-user-role"] = String(decoded.role);
    next();
  } catch {
    next(new AppError(401, "INVALID_TOKEN", "Access token is invalid or expired"));
  }
}
