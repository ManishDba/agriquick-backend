import sequelize from "../../config/db.js";
import { readFileSync } from "node:fs";

// Health: uptime + DB (galti ka asli message bahar nahi; logs mein). Load balancer / monitoring ke liye.
const version = (() => {
  try {
    return JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url))).version;
  } catch {
    return null;
  }
})();

export const checkDatabase = async () => {
  const start = Date.now();
  try {
    await sequelize.authenticate();
    return { db: "connected", dbLatencyMs: Date.now() - start };
  } catch {
    return { db: "disconnected" };
  }
};

export const healthInfo = async () => {
  const db = await checkDatabase();
  return { status: db.db === "connected" ? "ok" : "degraded", ...db, uptimeSec: Math.round(process.uptime()), version, time: new Date().toISOString() };
};
