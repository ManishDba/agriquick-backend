// Bahar ke raaston (EMAIL / SMS / WHATSAPP) ke providers. Kaunsa provider: .env
//   NOTIFY_EMAIL_PROVIDER    = smtp | console | off
//   NOTIFY_SMS_PROVIDER      = twilio | console | off
//   NOTIFY_WHATSAPP_PROVIDER = twilio | console | off
// (purane naam REMINDER_*_PROVIDER bhi chalte hain). Na likha ho: development mein console (asli sandesh nahi),
// production mein email smtp, SMS / WhatsApp band. Console production mein kabhi nahi.
// Login OTP alag: NOTIFY_OTP_EMAIL_PROVIDER (default smtp, jaise pehle) -> OTP hamesha asli email se.
// Naya provider (jaise MSG91) = nayi file + registerProvider("SMS", "msg91", provider) (contract: { name, isAvailable(), send() }).
//   send({ channel, to, message, subject, highlight, link }) -> { status: "SENT" | "QUEUED", providerMessageId }
//   fail -> throw (err.permanent = true ho to dobara koshish nahi)
import consoleProvider from "./console.provider.js";
import smtpProvider from "./smtp.provider.js";
import { twilioSms, twilioWhatsapp } from "./twilio.provider.js";

const PROVIDERS = {
  email: { smtp: smtpProvider, console: consoleProvider },
  sms: { twilio: twilioSms, console: consoleProvider },
  whatsapp: { twilio: twilioWhatsapp, console: consoleProvider },
};

const key = (channel) => String(channel || "").toLowerCase();

/** Naya provider jodo (doosra SMS gateway, ya test mein nakli) */
export const registerProvider = (channel, name, provider) => {
  PROVIDERS[key(channel)][name] = { ...provider, name: provider.name || name };
};

const configured = (channel, purpose) => {
  const upper = key(channel).toUpperCase();
  if (purpose === "otp") return process.env[`NOTIFY_OTP_${upper}_PROVIDER`] || (upper === "EMAIL" ? "smtp" : null);
  return process.env[`NOTIFY_${upper}_PROVIDER`] || process.env[`REMINDER_${upper}_PROVIDER`] || null;
};

/** Raaste ka chalu provider ya null (band / configure nahi). channel: EMAIL | email ... ; purpose: "otp" */
export const getChannelProvider = (channel, { purpose } = {}) => {
  const production = process.env.NODE_ENV === "production";
  const fallback = production ? (key(channel) === "email" ? "smtp" : "off") : "console";
  const name = (configured(channel, purpose) || fallback).toLowerCase();
  const provider = PROVIDERS[key(channel)]?.[name];
  if (!provider || (provider === consoleProvider && production) || !provider.isAvailable()) return null;
  return provider;
};

/** { whatsapp: "twilio" | null, sms: ..., email: ... } (collections ki purani shakal) */
export const channelAvailability = () => Object.fromEntries(Object.keys(PROVIDERS).map((c) => [c, getChannelProvider(c)?.name || null]));
