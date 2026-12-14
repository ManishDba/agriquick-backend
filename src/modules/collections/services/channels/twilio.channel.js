// Twilio: SMS + WhatsApp (REST API, bina SDK). Secret sirf .env mein, kabhi log / frontend mein nahi.
//   TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_SMS_FROM (+1...), TWILIO_WHATSAPP_FROM (+1...)
// Delivery ki haalat Twilio callback se: PUBLIC_URL/api/collections/reminders/webhook/twilio
// WhatsApp par business ko pehle bheje sandesh ke liye Twilio / Meta mein approved template chahiye.
import crypto from "node:crypto";

const env = () => ({
  sid: process.env.TWILIO_ACCOUNT_SID,
  token: process.env.TWILIO_AUTH_TOKEN,
  smsFrom: process.env.TWILIO_SMS_FROM,
  whatsappFrom: process.env.TWILIO_WHATSAPP_FROM,
});

export const twilioCallbackUrl = () => (process.env.PUBLIC_URL ? `${process.env.PUBLIC_URL.replace(/\/$/, "")}/api/collections/reminders/webhook/twilio` : null);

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

const make = (channel) => ({
  name: "twilio",
  isAvailable: () => {
    const e = env();
    return Boolean(e.sid && e.token && (channel === "whatsapp" ? e.whatsappFrom : e.smsFrom));
  },
  send: async ({ to, message }) => {
    const e = env();
    const from = channel === "whatsapp" ? `whatsapp:${e.whatsappFrom}` : e.smsFrom;
    const body = new URLSearchParams({ From: from, To: channel === "whatsapp" ? `whatsapp:${to}` : to, Body: message });
    if (twilioCallbackUrl()) body.set("StatusCallback", twilioCallbackUrl());
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(e.sid)}/Messages.json`, {
      method: "POST",
      headers: { Authorization: `Basic ${Buffer.from(`${e.sid}:${e.token}`).toString("base64")}`, "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(15000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Twilio ${res.status}${data?.code ? ` (code ${data.code})` : ""}`);
    return { status: "QUEUED", providerMessageId: data.sid }; // SENT / DELIVERED callback se
  },
});

export const twilioSms = make("sms");
export const twilioWhatsapp = make("whatsapp");
