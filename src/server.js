import "dotenv/config";
import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import { connectDatabase } from "./config/db.js";
import { loadModules } from "./core/moduleLoader.js";
import shopContext from "./middlewares/shopContext.js";
import { requestContext } from "./core/requestContext.js";
import { mountUploads } from "./core/storage.js";
import { notFound, errorHandler } from "./middlewares/errorHandler.js";
import { logger, requestLogger } from "./core/logger.js";
import { securityHeaders, checkProductionEnv } from "./core/security.js";
import sequelize from "./config/db.js";
import { customerSees, CUSTOMER_FEATURES } from "./config/features.js";
import { optionalAuthenticate, moduleShopId, isCustomerRequest } from "./modules/authentication/middlewares/authenticate.js";

// Production: galat / kam .env par shuru hi nahi (kya theek karna hai, saaf likha)
const envProblems = checkProductionEnv();
if (envProblems.length) {
  logger.error("Production configuration is incomplete", { problems: envProblems });
  process.exit(1);
}

const app = express();
app.disable("x-powered-by");
const PORT = process.env.PORT || 5000;

app.use(
  cors({
    origin: process.env.CLIENT_URL || "http://localhost:3000",
    credentials: true, // login cookie ke liye
  })
);
// rawBody: payment gateway webhook ka signature asli bytes par jaancha jata hai (payments module)
app.use(
  express.json({
    verify: (req, res, buf) => {
      if (req.originalUrl.startsWith("/api/payments/webhook") || req.originalUrl.startsWith("/api/payments/razorpay/webhook")) req.rawBody = buf;
    },
  })
);
app.use(cookieParser());
app.use(shopContext);
// Request context (kaun / IP / raasta): audit log isi se (core/requestContext.js)
app.use(requestContext);
app.use(securityHeaders);
app.use(requestLogger);
// Proxy (nginx / load balancer) ke peeche asli IP: .env TRUST_PROXY=1
if (process.env.TRUST_PROXY) app.set("trust proxy", Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY);

// Local storage wali files (logo...). Cloudinary par ho to ye khaali rehta hai.
mountUploads(app);

app.get("/", (req, res) => {
  res.json({ message: "AgriQuick API is running" });
});

// Saare enabled modules yahan apne aap lag jaate hain
const enabledModules = loadModules(app); // function: abhi chalu modules (super admin ke switch samet)

// Frontend ko pata chale ki kaunse features chalu hain
// (login user ki shop / guest ki site wali shop ke hisaab se; super admin ko sab)
app.get("/api/modules", optionalAuthenticate, (req, res) => {
  res.set("Cache-Control", "no-store");
  const shopId = moduleShopId(req);
  const hidden = isCustomerRequest(req) ? Object.keys(CUSTOMER_FEATURES).filter((key) => !customerSees(key, shopId)) : []; // grahak ke app mein chhupa
  res.json({ success: true, modules: enabledModules(shopId).filter((m) => !hidden.includes(m)), hidden });
});

app.use(notFound);
app.use(errorHandler);

await connectDatabase();

const server = app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`); // tests isi line ka intezaar karte hain
  logger.info("server started", { port: Number(PORT), env: process.env.NODE_ENV || "development" });
});

// Band karna (deploy / restart): nayi requests band, chal rahi poori, phir DB band. 10 sec mein na ho to zabardasti.
const shutdown = (signal) => {
  logger.info("shutting down", { signal });
  server.close(async () => {
    await sequelize.close().catch(() => {});
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
};
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
// Anjaani galti: log karo (request id ke saath agar ho); unhandled rejection par server chalta rahe, uncaught par band (process manager dobara chalata hai)
process.on("unhandledRejection", (reason) => logger.error("unhandled promise rejection", { err: reason instanceof Error ? reason : new Error(String(reason)) }));
process.on("uncaughtException", (err) => {
  logger.error("uncaught exception", { err });
  shutdown("uncaughtException");
});
