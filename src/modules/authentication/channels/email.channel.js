import { sendOtpMessage } from "../../notifications/services/dispatch.service.js";

// Har OTP channel ka ek hi contract hai:
//   { name, userField, isValidIdentifier(value), normalize(value),
//     send({ to, code, expiresInSeconds, language }) }
// userField = User model ka kaunsa column is channel se match hota hai (sms/whatsapp -> "phone")
// Bhejna notifications module se: template "auth.otp" (admin badal sakta hai), provider NOTIFY_OTP_EMAIL_PROVIDER
// (default smtp), itihaas mein sirf "bheja / fail" - OTP kabhi save nahi.

export default {
  name: "email",
  userField: "email",

  normalize: (value) => String(value || "").trim().toLowerCase(),

  isValidIdentifier: (value) =>
    typeof value === "string" &&
    value.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value),

  async send({ to, code, expiresInSeconds, language = "en", userId = null }) {
    await sendOtpMessage({ channel: "EMAIL", to, code, minutes: Math.round(expiresInSeconds / 60), language, userId });
  },
};
