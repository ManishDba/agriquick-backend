// Har HTTP request ka context (AsyncLocalStorage): kaun (actor), kahan se (IP), kaunsa raasta, request id.
// Isi request ke andar ke saare async kaam (services, Sequelize hooks) getContext() se padh sakte hain -
// audit log ko actor ke liye har function mein user pass nahi karna padta.
import { AsyncLocalStorage } from "node:async_hooks";
import crypto from "node:crypto";

const storage = new AsyncLocalStorage();

export const getContext = () => storage.getStore() || null;

/** Login hone par (authenticate middleware) */
export const setActor = (user) => {
  const ctx = storage.getStore();
  if (ctx) ctx.actor = user;
};

/** Kisi kaam ko diye context mein chalao (jaise test / script) */
export const runWithContext = (ctx, fn) => storage.run(ctx, fn);

/** Express middleware: request ka context shuru */
export const requestContext = (req, res, next) => {
  const ctx = {
    requestId: crypto.randomBytes(8).toString("hex"),
    ip: req.ip || req.socket?.remoteAddress || null,
    userAgent: String(req.get("user-agent") || "").slice(0, 200) || null,
    method: req.method,
    path: req.originalUrl.split("?")[0].slice(0, 200),
    actor: null,
  };
  storage.run(ctx, () => next());
};
