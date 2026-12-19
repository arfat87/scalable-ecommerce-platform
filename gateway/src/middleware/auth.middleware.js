import jwt from "jsonwebtoken";
import { AppError } from "../../../shared/errors/index.js";

const ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || "dev_access_secret";

const PUBLIC_ROUTES = [
  { method: "GET", path: "/health" },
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

export function jwtAuthMiddleware(req, _res, next) {
  // Client ko spoofed internal headers bhejne se roko
  delete req.headers["x-user-id"];
  delete req.headers["x-user-role"];

  if (isPublic(req)) {
    return next();
  }

  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return next(new AppError(401, "UNAUTHORIZED", "Missing or malformed Authorization header"));
  }

  const token = authHeader.slice(7);
  try {
    const decoded = jwt.verify(token, ACCESS_SECRET);
    req.headers["x-user-id"] = String(decoded.userId);
    req.headers["x-user-role"] = String(decoded.role);
    next();
  } catch {
    next(new AppError(401, "INVALID_TOKEN", "Access token is invalid or expired"));
  }
}
