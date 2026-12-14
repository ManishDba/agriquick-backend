// Notification ke raaste, shreniyan (preferences), retry. Sab .env se badal sakte hain.

/** Raaste: app ke andar (bell) + bahar (provider se) */
export const CHANNELS = ["IN_APP", "EMAIL", "SMS", "WHATSAPP"];
export const EXTERNAL_CHANNELS = ["EMAIL", "SMS", "WHATSAPP"];
export const LOCALES = ["en", "hi"];
export const DEFAULT_LOCALE = "en";

/**
 * Shreniyan: user inhi par raaste chalu / band karta hai.
 *   mandatory -> band nahi ho sakti (login OTP, suraksha)
 *   scopes    -> kis role scope ko settings mein dikhe (platform / shop / self)
 */
export const CATEGORIES = {
  security: { mandatory: true, scopes: ["platform", "shop", "self"] },
  orders: { scopes: ["platform", "shop", "self"] },
  payments: { scopes: ["platform", "shop", "self"] },
  khata: { scopes: ["self"] },
  delivery: { scopes: ["platform", "shop", "self"] },
  general: { scopes: ["platform", "shop", "self"] }, // announcements, shikayat, shop ki haalat
};
export const CATEGORY_KEYS = Object.keys(CATEGORIES);

/** Bahar ke sandesh (outbox) ki haalat */
export const DELIVERY_STATUSES = ["QUEUED", "SENDING", "SENT", "DELIVERED", "FAILED"];

const num = (value, fallback, min = 1) => {
  const n = Number(value);
  return Number.isFinite(n) && n >= min ? Math.floor(n) : fallback;
};

/** Platform par chalu raaste (master switch). NOTIFY_CHANNELS=IN_APP,EMAIL -> SMS / WhatsApp kahin nahi */
export const enabledChannels = () => {
  const raw = process.env.NOTIFY_CHANNELS;
  if (!raw) return CHANNELS;
  const list = raw.split(",").map((c) => c.trim().toUpperCase());
  return CHANNELS.filter((c) => c === "IN_APP" || list.includes(c)); // app ke andar hamesha
};

/** Kitni baar koshish (pehli + retry). NOTIFY_MAX_ATTEMPTS, default 4 */
export const maxAttempts = () => num(process.env.NOTIFY_MAX_ATTEMPTS, 4);

/** n-vi koshish fail -> agli kab (minute): 1, 5, 30, phir 120 */
const BACKOFF_MINUTES = [1, 5, 30, 120];
export const retryDelayMs = (attempt) => BACKOFF_MINUTES[Math.min(attempt - 1, BACKOFF_MINUTES.length - 1)] * 60_000;

/** Retry sweep har N second (NOTIFY_RETRY_SECONDS, default 60). NOTIFY_RETRY=off -> band */
export const retrySweepSeconds = () => num(process.env.NOTIFY_RETRY_SECONDS, 60, 5);
export const retryEnabled = () => (process.env.NOTIFY_RETRY || "").toLowerCase() !== "off";

/** SENDING mein itni der atka (server band hua) -> wapas QUEUED */
export const STUCK_SENDING_MS = 10 * 60_000;

/** Template ki seemayein */
export const TEMPLATE_LIMITS = { title: 200, body: 2000, smsBody: 600 };
