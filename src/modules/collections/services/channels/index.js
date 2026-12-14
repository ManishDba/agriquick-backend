// Kaunsa raasta kis provider se (.env):
//   REMINDER_WHATSAPP_PROVIDER = twilio | console | off
//   REMINDER_SMS_PROVIDER      = twilio | console | off
//   REMINDER_EMAIL_PROVIDER    = smtp | console | off
// Na likha ho: development mein console (asli sandesh nahi), production mein whatsapp/sms band, email smtp.
// Naya provider (jaise MSG91) = nayi file + yahan ek line.
import consoleChannel from "./console.channel.js";
import emailChannel from "./email.channel.js";
import { twilioSms, twilioWhatsapp } from "./twilio.channel.js";

const PROVIDERS = {
  whatsapp: { twilio: twilioWhatsapp, console: consoleChannel },
  sms: { twilio: twilioSms, console: consoleChannel },
  email: { smtp: emailChannel, console: consoleChannel },
};

const ENV_KEY = { whatsapp: "REMINDER_WHATSAPP_PROVIDER", sms: "REMINDER_SMS_PROVIDER", email: "REMINDER_EMAIL_PROVIDER" };

/** Raaste ka chalu provider ya null (band / configure nahi) */
export const getChannelProvider = (channel) => {
  const production = process.env.NODE_ENV === "production";
  const fallback = production ? (channel === "email" ? "smtp" : "off") : "console";
  const name = (process.env[ENV_KEY[channel]] || fallback).toLowerCase();
  const provider = PROVIDERS[channel]?.[name];
  if (!provider || (provider === consoleChannel && production) || !provider.isAvailable()) return null;
  return provider;
};

/** { whatsapp: "twilio" | null, sms: ..., email: ... } */
export const channelAvailability = () => Object.fromEntries(Object.keys(PROVIDERS).map((c) => [c, getChannelProvider(c)?.name || null]));
