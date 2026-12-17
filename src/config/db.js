import { Sequelize } from "sequelize";
import "dotenv/config";
import { logger } from "../core/logger.js";

// Sab values env se (kabhi code mein password nahi). Render / Supabase: DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASSWORD.
// DB_DIALECT na ho to postgres (app sirf Postgres par chalta hai) - warna Sequelize "Dialect needs to be explicitly supplied" deta hai.
const dialect = process.env.DB_DIALECT || "postgres";
const host = process.env.DB_HOST || "localhost";
const isLocalHost = ["localhost", "127.0.0.1", "::1"].includes(host);
// SSL: DB_SSL=true/false se tay; na likha ho to bahar ke server (Supabase) par chalu, localhost par band
const useSsl = process.env.DB_SSL ? process.env.DB_SSL === "true" : !isLocalHost;

/** Kaunsi DB env values gayab hain (startup par saaf galti ke liye) */
export const missingDbEnv = () => ["DB_HOST", "DB_NAME", "DB_USER", "DB_PASSWORD"].filter((key) => !process.env[key]);

const sequelize = new Sequelize(process.env.DB_NAME, process.env.DB_USER, process.env.DB_PASSWORD, {
  host,
  port: Number(process.env.DB_PORT) || 5432,
  dialect,
  logging: false,
  // Supabase pooler (session mode) mein connection seemit hain (free plan ~15): DB_POOL_MAX se kam-zyada karo
  pool: { max: Number(process.env.DB_POOL_MAX) || 5, min: 0, idle: 10_000, acquire: 30_000 },
  // Supabase / managed Postgres: connection encrypted
  ...(useSsl && { dialectOptions: { ssl: { require: true, rejectUnauthorized: false } } }),
});

export const connectDatabase = async () => {
  const missing = missingDbEnv();
  if (missing.length) {
    logger.error("Database configuration is incomplete", { missing });
    process.exit(1);
  }
  try {
    await sequelize.authenticate();
    logger.info("database connected", { host, ssl: useSsl });
  } catch (error) {
    // Password kabhi log nahi; sirf host + galti
    logger.error("database connection failed", { host, port: Number(process.env.DB_PORT) || 5432, error: error.message });
    process.exit(1);
  }
};

export default sequelize;
