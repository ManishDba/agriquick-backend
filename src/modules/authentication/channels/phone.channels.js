import { normalizePhone } from "../../../core/validation.js";
import { sendVia } from "./email.channel.js";

// Mobile number wale channels (SMS, WhatsApp): User.phone se match, number hamesha +91XXXXXXXXXX roop mein.
const phoneChannel = (name, channel) => ({
  name,
  userField: "phone",
  normalize: (value) => normalizePhone(value) || String(value || "").trim(),
  isValidIdentifier: (value) => typeof value === "string" && /^\+\d{8,15}$/.test(value),
  send: sendVia(channel),
});

export const sms = phoneChannel("sms", "SMS");
export const whatsapp = phoneChannel("whatsapp", "WHATSAPP");
