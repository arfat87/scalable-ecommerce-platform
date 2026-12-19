export class AppError extends Error {
  constructor(statusCode, errorCode, message) {
    super(message);
    this.statusCode = statusCode;
    this.errorCode = errorCode;
  }
}

export function errorHandler(err, req, res, _next) {
  const statusCode = err.statusCode || 500;
  res.status(statusCode).json({
    errorCode: err.errorCode || "INTERNAL_SERVER_ERROR",
    message: err.message || "Something went wrong",
    correlationId: req.headers["x-correlation-id"] || null,
  });
}
