// App ka logger: development mein padhne layak line, production mein JSON (log tools - Loki / CloudWatch / ELK - ke liye).
//   LOG_LEVEL = error | warn | info | debug (default: production info, warna debug)
//   LOG_FORMAT = json | pretty (default: production json)
// Request id (core/requestContext) har line mein apne aap. Password / token / OTP kabhi log mat karo.
import { getContext } from "./requestContext.js";

const LEVELS = { error: 0, warn: 1, info: 2, debug: 3 };
const production = () => process.env.NODE_ENV === "production";
const level = () => LEVELS[process.env.LOG_LEVEL] ?? (production() ? LEVELS.info : LEVELS.debug);
const json = () => (process.env.LOG_FORMAT || (production() ? "json" : "pretty")) === "json";

const errorFields = (err) => (err instanceof Error ? { error: err.message, code: err.code, stack: err.stack } : {});

const write = (lvl, message, fields = {}) => {
  if (LEVELS[lvl] > level()) return;
  const ctx = getContext();
  const entry = { time: new Date().toISOString(), level: lvl, msg: message, ...(ctx?.requestId ? { requestId: ctx.requestId } : {}), ...fields };
  if (fields.err) Object.assign(entry, errorFields(fields.err), { err: undefined });
  const out = lvl === "error" || lvl === "warn" ? console.error : console.log;
  if (json()) out(JSON.stringify(entry));
  else out(`[${lvl}] ${message}${entry.requestId ? ` (req ${entry.requestId})` : ""}${Object.keys(fields).length ? ` ${JSON.stringify({ ...fields, err: undefined })}` : ""}${entry.stack ? `\n${entry.stack}` : ""}`);
};

export const logger = {
  error: (msg, fields) => write("error", msg, fields),
  warn: (msg, fields) => write("warn", msg, fields),
  info: (msg, fields) => write("info", msg, fields),
  debug: (msg, fields) => write("debug", msg, fields),
};

/** Har request ki ek line: method, raasta, status, samay, user (LOG_REQUESTS=false se band; health check nahi) */
export const requestLogger = (req, res, next) => {
  const enabled = (process.env.LOG_REQUESTS || (production() ? "true" : "false")).toLowerCase() === "true";
  if (!enabled || req.path.startsWith("/api/health")) return next();
  const start = process.hrtime.bigint();
  res.on("finish", () => {
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    const fields = { method: req.method, path: req.originalUrl.split("?")[0], status: res.statusCode, ms: Math.round(ms), userId: req.user?.id ?? null, ip: req.ip };
    write(res.statusCode >= 500 ? "error" : res.statusCode >= 400 ? "warn" : "info", "request", fields);
  });
  next();
};
