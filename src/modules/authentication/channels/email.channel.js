import { sendOtpMessage } from "../../notifications/services/dispatch.service.js";

// Har OTP channel ka ek hi contract hai:
//   { name, userField, isValidIdentifier(value), normalize(value),
//     send({ to, code, expiresInSeconds, language, userId, shopId, provider }) }
// userField = User model ka kaunsa column is channel se match hota hai (sms/whatsapp -> "phone")
// Bhejna notifications module se: template "auth.otp" (admin badal sakta hai). provider = OTP settings ka
// chuna hua (Super Admin: shop / global); na ho to .env (NOTIFY_OTP_EMAIL_PROVIDER, default smtp).
// Itihaas mein sirf "bheja / fail" - OTP kabhi save nahi.

/** Teeno channels ka common bhejna (channel = EMAIL | SMS | WHATSAPP) */
export const sendVia = (channel) =>
  async function send({ to, code, expiresInSeconds, language = "en", userId = null, shopId = null, provider, event, vars }) {
    await sendOtpMessage({ channel, to, code, minutes: Math.round((expiresInSeconds || 0) / 60), language, userId, shopId, provider, event, vars });
  };

export default {
  name: "email",
  userField: "email",

  normalize: (value) => String(value || "").trim().toLowerCase(),

  isValidIdentifier: (value) =>
    typeof value === "string" &&
    value.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value),

  send: sendVia("EMAIL"),
};
