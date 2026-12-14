import modules from "../modules/index.js";
import { isFeatureEnabled } from "../config/features.js";

// Har module apna { name, basePath, router } deta hai.
// Loader sirf enabled modules ke routes /api/<basePath> par lagata hai.
// Naya module = modules/index.js mein ek line. server.js chhune ki zaroorat nahi.

export const loadModules = (app) => {
  const enabled = [];

  for (const mod of modules) {
    if (!mod.alwaysEnabled && !isFeatureEnabled(mod.name)) {
      console.log(`[modules] ${mod.name} -> disabled`);
      continue;
    }
    // Kuch modules (jaise shops) abhi sirf models dete hain, routes nahi
    if (mod.router) app.use(`/api/${mod.basePath}`, mod.router);
    mod.start?.(); // background kaam (jaise reminders ka scheduler) - sirf server par, scripts mein nahi
    enabled.push(mod.name);
  }

  console.log(`[modules] enabled: ${enabled.join(", ")}`);
  return enabled;
};
