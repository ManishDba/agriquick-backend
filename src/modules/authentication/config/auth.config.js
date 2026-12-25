// Authentication ki saari settings ek jagah. .env se badli ja sakti hain.

const num = (value, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

const required = (name) => {
  const value = process.env[name];
  if (!value || value.length < 32) {
    throw new Error(`${name} .env mein set nahi hai (kam se kam 32 characters chahiye)`);
  }
  return value;
};

export const authConfig = {
  otp: {
    length: 6,
    expiryMinutes: num(process.env.OTP_EXPIRY_MINUTES, 5),
    maxAttempts: num(process.env.OTP_MAX_ATTEMPTS, 5), // ek OTP par galat koshish
    resendCooldownSeconds: num(process.env.OTP_RESEND_COOLDOWN_SECONDS, 60),
    maxSendsPerHour: num(process.env.OTP_MAX_SENDS_PER_HOUR, 5), // ek email par
    // SIRF development: email fail ho to OTP server terminal mein dikhe (API response mein kabhi nahi).
    // Production (NODE_ENV=production) mein ye hamesha band rahta hai.
    get devConsoleFallback() {
      return process.env.NODE_ENV !== "production" && process.env.OTP_DEV_CONSOLE === "true";
    },
    get secret() {
      return required("OTP_SECRET");
    },
  },
  jwt: {
    expiresIn: process.env.JWT_EXPIRES_IN || "7d",
    get secret() {
      return required("JWT_SECRET");
    },
  },
  cookie: {
    name: "aq_token",
    // Production mein frontend/backend alag subdomain par hon to set karo: .agriquick.com
    domain: process.env.COOKIE_DOMAIN || undefined,
    secure: process.env.NODE_ENV === "production",
    maxAgeMs: num(process.env.AUTH_COOKIE_MAX_AGE_DAYS, 7) * 24 * 60 * 60 * 1000,
  },
  // SIRF development: demo accounts (@agriquick.local) bina OTP ke login.
  // Teeno zaroori: DEV_LOGIN=true, NODE_ENV production nahi, email isi domain ka.
  devLogin: {
    get enabled() {
      return process.env.NODE_ENV !== "production" && process.env.DEV_LOGIN === "true";
    },
    domain: "@agriquick.local",
  },
  // "Sign in with Google" (sirf CUSTOMER). GOOGLE_CLIENT_ID khaali = band, button dikhta hi nahi.
  // Client ID gupt nahi hai (browser mein jaati hai); client secret ki zaroorat nahi.
  google: {
    get clientId() {
      return String(process.env.GOOGLE_CLIENT_ID || "").trim();
    },
    get enabled() {
      return /^[\w.-]+\.apps\.googleusercontent\.com$/.test(this.clientId);
    },
    get misconfigured() {
      return Boolean(this.clientId) && !this.enabled;
    },
    // GOOGLE_JWKS_URL sirf tests ke liye; production mein hamesha Google ki asli keys
    get jwksUrl() {
      const test = process.env.NODE_ENV !== "production" && process.env.GOOGLE_JWKS_URL;
      return test || "https://www.googleapis.com/oauth2/v3/certs";
    },
  },
  // Payment gateway (Razorpay) verification ka demo CUSTOMER: ek tay email + tay OTP, koi email nahi jaata.
  // Production mein bhi chal sakta hai (reviewer live site par checkout karta hai) - kaam khatam hote hi
  // DEMO_LOGIN_ENABLED=false karo. OTP sirf backend .env mein; kabhi frontend / API response mein nahi.
  // Galat config (email ya 6 ank ka OTP nahi) = band.
  demoLogin: {
    get email() {
      return String(process.env.DEMO_USER_EMAIL || "").trim().toLowerCase();
    },
    get otp() {
      return String(process.env.DEMO_USER_OTP || "").trim();
    },
    get misconfigured() {
      return process.env.DEMO_LOGIN_ENABLED === "true" && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(this.email) || !/^\d{6}$/.test(this.otp));
    },
    get enabled() {
      return process.env.DEMO_LOGIN_ENABLED === "true" && !this.misconfigured;
    },
  },
  // Kaunse OTP channels chalu hain (future: sms, whatsapp)
  enabledChannels: (process.env.AUTH_OTP_CHANNELS || "email").split(",").map((c) => c.trim()),
};
