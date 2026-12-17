// Bina library ke zaroori security headers + production env ki jaanch (galat config par server shuru hi na ho).

/** API ke liye headers. Uploads (tasveerein) doosre origin (frontend) par dikhti hain -> CORP cross-origin wahan. */
export const securityHeaders = (req, res, next) => {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Resource-Policy": req.path.startsWith("/uploads") ? "cross-origin" : "same-site",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  });
  if (!req.path.startsWith("/uploads")) res.set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
  // HTTPS ke peeche hi (HSTS=true): browser hamesha https se aaye
  if (process.env.HSTS === "true") res.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  next();
};

/** Production mein zaroori .env - kami ho to saaf galti (kya chahiye) aur band */
export const checkProductionEnv = () => {
  // Render khud RENDER=true lagata hai: wahan NODE_ENV=production bhoolna = mock payment, bina secure cookie -> chalne hi na do
  if (process.env.RENDER === "true" && process.env.NODE_ENV !== "production") return ["NODE_ENV must be production on Render"];
  if (process.env.NODE_ENV !== "production") return [];
  const problems = [];
  for (const key of ["DB_HOST", "DB_NAME", "DB_USER", "DB_PASSWORD", "CLIENT_URL", "PUBLIC_URL"]) if (!process.env[key]) problems.push(`${key} missing`);
  for (const key of ["JWT_SECRET", "OTP_SECRET", "CONFIG_ENCRYPTION_KEY"]) if (!process.env[key] || process.env[key].length < 32) problems.push(`${key} must be at least 32 characters`);
  if (process.env.JWT_SECRET && process.env.JWT_SECRET === process.env.OTP_SECRET) problems.push("JWT_SECRET and OTP_SECRET must be different");
  const configKey = process.env.CONFIG_ENCRYPTION_KEY;
  if (configKey && (configKey === process.env.JWT_SECRET || configKey === process.env.OTP_SECRET)) problems.push("CONFIG_ENCRYPTION_KEY must be different from JWT_SECRET and OTP_SECRET");
  if (process.env.CLIENT_URL && !process.env.CLIENT_URL.startsWith("https://")) problems.push("CLIENT_URL must use https:// in production");
  if (process.env.DEV_LOGIN === "true") problems.push("DEV_LOGIN must be off in production");
  if (process.env.OTP_DEV_CONSOLE === "true") problems.push("OTP_DEV_CONSOLE must be off in production");
  if ((process.env.PAYMENT_GATEWAY || "").toLowerCase() === "mock") problems.push("PAYMENT_GATEWAY=mock is not allowed in production");
  return problems;
};
