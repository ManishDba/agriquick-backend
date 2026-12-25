// Sab modules ke validators ke chhote common helpers.

/** String ho to trim, warna "" */
export const str = (v) => (typeof v === "string" ? v.trim() : "");

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

// +91 98220 45190 / 9822045190: ank, space, -, aur shuru mein +
export const PHONE_RE = /^\+?[0-9][0-9\s-]{6,18}[0-9]$/;

/**
 * Mobile number ek hi roop mein (+<country><number>) taaki "98220 45190" aur
 * "+91 9822045190" ek hi number maane jayen. Bina country code wale number par
 * DEFAULT_COUNTRY_CODE (.env, default 91 = India) lagta hai.
 * Galat number -> null
 */
export const normalizePhone = (raw) => {
  const value = str(raw);
  if (!PHONE_RE.test(value)) return null;
  const digits = value.replace(/[\s-]/g, "");
  if (digits.startsWith("+")) return digits;
  const country = (process.env.DEFAULT_COUNTRY_CODE || "91").replace(/\D/g, "");
  const local = digits.replace(/^0+/, ""); // 098220... -> 98220...
  if (local.length === 10) return `+${country}${local}`;
  if (local.startsWith(country) && local.length === 10 + country.length) return `+${local}`;
  return null;
};

/** http/https URL (saaf roop mein) ya null. javascript:, data: jaise kabhi nahi. */
export const parseHttpUrl = (raw, maxLength = 300) => {
  const text = str(raw);
  if (!text || text.length > maxLength) return null;
  try {
    const url = new URL(text);
    return ["https:", "http:"].includes(url.protocol) ? url.toString() : null;
  } catch {
    return null;
  }
};

const MAX_AMOUNT = 9_999_999_999.99;

/** Rupaye: "1,250.50" / 1250.5 -> 1250.5 (2 decimal tak). Galat ya bahut bada -> null. Minus bhi padhta hai. */
export const parseAmount = (raw) => {
  const text = String(raw ?? "").replace(/[,\s₹]/g, "");
  if (!/^-?\d+(\.\d{1,2})?$/.test(text)) return null;
  const n = Number(text);
  return Math.abs(n) <= MAX_AMOUNT ? n : null;
};

/** Maatra (pack size, stock): "1,250.5" -> 1250.5, 3 decimal tak, 0 ya upar. Galat / max se upar -> null */
export const parseQuantity = (raw, max = 10_000_000) => {
  const text = String(raw ?? "").replace(/[,\s]/g, "");
  if (!/^\d+(\.\d{1,3})?$/.test(text)) return null;
  const n = Number(text);
  return n <= max ? n : null;
};

/** "2026-12-10" -> "2026-12-10" (asli tareekh ho tabhi). Galat -> null */
export const parseDate = (raw) => {
  const text = str(raw);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const d = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === text ? text : null;
};

/** Aaj ki tareekh (YYYY-MM-DD) */
// India ke samay se (UTC se raat 12 se 5:30 tak kal ki tareekh aati thi)
export const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

/** "12" / 12 -> 12. Khaali -> null. Galat -> NaN (validator error dega) */
export const optionalId = (v) => (v === undefined || v === null || v === "" ? null : Number(v));

export const isId = (n) => Number.isInteger(n) && n > 0;

/** Query string se page/limit (seemit range mein) */
export const pageParams = (query, { defaultLimit = 20, maxLimit = 100 } = {}) => {
  const page = Math.max(1, Number.parseInt(query.page, 10) || 1);
  const limit = Math.min(maxLimit, Math.max(1, Number.parseInt(query.limit, 10) || defaultLimit));
  return { page, limit };
};
