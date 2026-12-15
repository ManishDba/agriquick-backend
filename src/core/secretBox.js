// Database mein rakhe jaane wale secrets (provider API keys, SMTP password) ka encryption.
// AES-256-GCM; key sirf backend .env ki CONFIG_ENCRYPTION_KEY (kam se kam 32 akshar) se nikalti hai.
// "context" AAD mein: ek row ka cipher doosri row / jagah mein kaam nahi karta.
// Roop: v1.<iv>.<tag>.<data> (base64url) - aage key badalni ho to v2.
import crypto from "node:crypto";

const VERSION = "v1";
const MIN_KEY_LENGTH = 32;

const rawKey = () => process.env.CONFIG_ENCRYPTION_KEY || "";

/** Key set hai aur kaafi lambi hai? (bina key secrets save nahi hote) */
export const secretBoxReady = () => rawKey().length >= MIN_KEY_LENGTH;

const key = () => {
  if (!secretBoxReady()) throw Object.assign(new Error("CONFIG_ENCRYPTION_KEY is not set (min 32 characters)"), { code: "CONFIG_KEY_MISSING" });
  return crypto.createHash("sha256").update(`agriquick:config:${rawKey()}`).digest();
};

/** JSON value -> cipher text */
export const sealJson = (value, context) => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key(), iv);
  cipher.setAAD(Buffer.from(String(context)));
  const data = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return [VERSION, ...[iv, cipher.getAuthTag(), data].map((b) => b.toString("base64url"))].join(".");
};

/** cipher text -> JSON value; chheda gaya / key badli / galat context -> null (kabhi throw nahi) */
export const openJson = (sealed, context) => {
  if (!sealed || !secretBoxReady()) return null;
  try {
    const [version, ...parts] = String(sealed).split(".");
    if (version !== VERSION || parts.length !== 3) return null;
    const [iv, tag, data] = parts.map((p) => Buffer.from(p, "base64url"));
    const decipher = crypto.createDecipheriv("aes-256-gcm", key(), iv);
    decipher.setAAD(Buffer.from(String(context)));
    decipher.setAuthTag(tag);
    return JSON.parse(Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8"));
  } catch {
    return null;
  }
};

/** UI ke liye: secret kabhi poora nahi - sirf "saved" aur aakhri 4 (lamba ho to) */
export const maskSecret = (value) => {
  const s = String(value || "");
  if (!s) return null;
  return s.length >= 12 ? `••••${s.slice(-4)}` : "••••••";
};
