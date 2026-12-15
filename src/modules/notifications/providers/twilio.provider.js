// Twilio: SMS + WhatsApp (REST API, bina SDK). Secret sirf .env mein, kabhi log / frontend mein nahi.
//   TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_SMS_FROM (+1...), TWILIO_WHATSAPP_FROM (+1...)
// Delivery ki haalat Twilio callback se: PUBLIC_URL/api/notifications/webhook/twilio
// WhatsApp par business ko pehle bheje sandesh ke liye Twilio / Meta mein approved template chahiye.
import crypto from "node:crypto";

const env = () => ({
  sid: process.env.TWILIO_ACCOUNT_SID,
  token: process.env.TWILIO_AUTH_TOKEN,
  smsFrom: process.env.TWILIO_SMS_FROM,
  whatsappFrom: process.env.TWILIO_WHATSAPP_FROM,
});

/** Server ka bahar se dikhne wala URL (PUBLIC_URL) + raasta; PUBLIC_URL na ho to null (callback nahi) */
export const publicUrl = (path) => (process.env.PUBLIC_URL ? `${process.env.PUBLIC_URL.replace(/\/$/, "")}${path}` : null);
export const TWILIO_CALLBACK_PATH = "/api/notifications/webhook/twilio";
export const twilioCallbackUrl = () => publicUrl(TWILIO_CALLBACK_PATH);

/** Twilio ka signature: base64(HMAC-SHA1(token, url + saare params key+value, key ke kram mein)) */
export const twilioSignature = (token, url, params) => {
  const data = Object.keys(params)
    .sort()
    .reduce((s, k) => s + k + params[k], url);
  return crypto.createHmac("sha1", token).update(data).digest("base64");
};

export const verifyTwilioSignature = (url, params, given) => {
  const { token } = env();
  if (!token || typeof given !== "string") return false;
  const expected = twilioSignature(token, url, params);
  return expected.length === given.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(given));
};

/** Twilio API ka base (test mein nakli server; warna asli) */
const apiBase = () => (process.env.TWILIO_API_BASE || "https://api.twilio.com").replace(/\/$/, "");
const basicAuth = (sid, token) => `Basic ${Buffer.from(`${sid}:${token}`).toString("base64")}`;

/**
 * credentials: () => { sid, token, smsFrom, whatsappFrom } - default .env; OTP settings (DB, encrypted) apna dete hain.
 * statusCallback: sirf .env wale account par (callback ka signature .env token se jaancha jaata hai)
 */
export const makeTwilio = (channel, credentials = env, { statusCallback = credentials === env } = {}) => ({
  name: "twilio",
  isAvailable: () => {
    const e = credentials();
    return Boolean(e.sid && e.token && (channel === "whatsapp" ? e.whatsappFrom : e.smsFrom));
  },
  /** Credentials sahi? (sandesh bheje bina: account ki jaankari padho) */
  test: async () => {
    const e = credentials();
    const res = await fetch(`${apiBase()}/2010-04-01/Accounts/${encodeURIComponent(e.sid)}.json`, { headers: { Authorization: basicAuth(e.sid, e.token) }, signal: AbortSignal.timeout(15000) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Twilio ${res.status}${data?.code ? ` (code ${data.code})` : ""}`);
    if (data.status && data.status !== "active") throw new Error(`Twilio account is ${data.status}`);
    return { ok: true };
  },
  send: async ({ to, message }) => {
    const e = credentials();
    const from = channel === "whatsapp" ? `whatsapp:${e.whatsappFrom}` : e.smsFrom;
    const body = new URLSearchParams({ From: from, To: channel === "whatsapp" ? `whatsapp:${to}` : to, Body: message });
    if (statusCallback && twilioCallbackUrl()) body.set("StatusCallback", twilioCallbackUrl());
    const res = await fetch(`${apiBase()}/2010-04-01/Accounts/${encodeURIComponent(e.sid)}/Messages.json`, {
      method: "POST",
      headers: { Authorization: basicAuth(e.sid, e.token), "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(15000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(`Twilio ${res.status}${data?.code ? ` (code ${data.code})` : ""}`);
      err.permanent = res.status >= 400 && res.status < 500 && res.status !== 429; // galat number / auth: dobara koshish bekaar
      throw err;
    }
    return { status: "QUEUED", providerMessageId: data.sid }; // SENT / DELIVERED callback se
  },
});

export const twilioSms = makeTwilio("sms");
export const twilioWhatsapp = makeTwilio("whatsapp");
