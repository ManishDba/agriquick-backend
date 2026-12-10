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

/** "12" / 12 -> 12. Khaali -> null. Galat -> NaN (validator error dega) */
export const optionalId = (v) => (v === undefined || v === null || v === "" ? null : Number(v));

export const isId = (n) => Number.isInteger(n) && n > 0;

/** Query string se page/limit (seemit range mein) */
export const pageParams = (query, { defaultLimit = 20, maxLimit = 100 } = {}) => {
  const page = Math.max(1, Number.parseInt(query.page, 10) || 1);
  const limit = Math.min(maxLimit, Math.max(1, Number.parseInt(query.limit, 10) || defaultLimit));
  return { page, limit };
};
