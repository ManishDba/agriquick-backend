// Configurable: koi bhi module .env se band/chalu karo
//   FEATURE_PRODUCTS=false  -> products module band (pakka: server par route hi nahi lagta)
// Agar variable nahi likha, to module chalu (default: enabled)
// Upar se super admin runtime par band kar sakta hai (platform module -> setFeatureOverrides): .env mein band
// module ko yahan se chalu nahi kar sakte.

let overrides = {};

/** Platform settings se (super admin): { reviews: false, ... } */
export const setFeatureOverrides = (map) => {
  overrides = { ...(map || {}) };
};

/** Sirf .env (server start par route lage ya nahi) */
export const isFeatureEnvEnabled = (moduleName) => {
  const value = process.env[`FEATURE_${moduleName.toUpperCase()}`];
  if (value === undefined) return true;
  return value.toLowerCase() === "true";
};

/** .env + super admin ka runtime switch */
export const isFeatureEnabled = (moduleName) => isFeatureEnvEnabled(moduleName) && overrides[moduleName] !== false;
