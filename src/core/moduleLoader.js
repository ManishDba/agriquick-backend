import modules from "../modules/index.js";
import AppError from "./AppError.js";
import { isFeatureEnabled, isFeatureEnvEnabled } from "../config/features.js";

// Har module apna { name, basePath, router } deta hai.
// Loader sirf .env se enabled modules ke routes /api/<basePath> par lagata hai.
// Super admin runtime par band kare (platform settings) to route laga rehta hai par 404 MODULE_DISABLED.
// Naya module = modules/index.js mein ek line. server.js chhune ki zaroorat nahi.

// Shop-wise switch: yahan sirf naam likhte hain; user pata chalne par authenticate jaanchta hai (assertShopModule).

const gate = (mod) => (req, res, next) => {
  if (!mod.alwaysEnabled) req.moduleName = mod.name;
  return mod.alwaysEnabled || isFeatureEnabled(mod.name) ? next() : next(new AppError("This feature is turned off", 404, { code: "MODULE_DISABLED" }));
};

export const loadModules = (app) => {
  const mounted = [];

  for (const mod of modules) {
    if (!mod.alwaysEnabled && !isFeatureEnvEnabled(mod.name)) {
      console.log(`[modules] ${mod.name} -> disabled`);
      continue;
    }
    // Kuch modules (jaise shops) abhi sirf models dete hain, routes nahi
    if (mod.router) app.use(`/api/${mod.basePath}`, gate(mod), mod.router);
    mod.start?.(); // background kaam (jaise reminders ka scheduler) - sirf server par, scripts mein nahi
    mounted.push(mod);
  }

  console.log(`[modules] enabled: ${mounted.map((m) => m.name).join(", ")}`);
  // Abhi chalu (runtime switch + shop ko diye hue) - /api/modules. shopId null = platform admin (sab)
  return (shopId = null) => mounted.filter((m) => m.alwaysEnabled || isFeatureEnabled(m.name, shopId)).map((m) => m.name);
};
