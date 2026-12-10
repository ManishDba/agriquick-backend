// Saare modules ke errors yahin aate hain -> ek jaisa JSON response:
//   { success: false, code, message, params?, errors?, retryAfter? }
// Frontend `code` se Hindi/English message dikhata hai; `message` English fallback hai.

export const notFound = (req, res) => {
  res.status(404).json({
    success: false,
    code: "ROUTE_NOT_FOUND",
    message: `Route not found: ${req.originalUrl}`,
  });
};

const codeForStatus = (status) =>
  ({ 400: "BAD_REQUEST", 401: "AUTH_REQUIRED", 403: "FORBIDDEN", 404: "NOT_FOUND", 429: "RATE_LIMITED" })[status] ||
  "SERVER_ERROR";

// eslint-disable-next-line no-unused-vars
export const errorHandler = (err, req, res, next) => {
  // err.status: Express ke apne errors (jaise galat JSON body -> 400)
  const statusCode = err.statusCode || err.status || 500;
  // AppError ka message safe hai; anjaana crash (500) ka message chhupao
  const unexpected = statusCode >= 500 && !err.isOperational;
  if (unexpected) console.error(err);

  const retryAfter = err.retryAfter || err.params?.seconds;
  if (retryAfter && statusCode === 429) res.set("Retry-After", String(retryAfter));

  res.status(statusCode).json({
    success: false,
    code: unexpected ? "SERVER_ERROR" : err.code || codeForStatus(statusCode),
    message: unexpected ? "Internal server error" : err.message,
    ...(err.params && !unexpected ? { params: err.params } : {}),
    ...(err.details ? { errors: err.details } : {}),
    ...(retryAfter && statusCode === 429 ? { retryAfter } : {}),
  });
};
