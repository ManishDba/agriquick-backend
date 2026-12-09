// Configurable: koi bhi module .env se band/chalu karo
//   FEATURE_PRODUCTS=false  -> products module band
// Agar variable nahi likha, to module chalu (default: enabled)

export const isFeatureEnabled = (moduleName) => {
  const value = process.env[`FEATURE_${moduleName.toUpperCase()}`];
  if (value === undefined) return true;
  return value.toLowerCase() === "true";
};
