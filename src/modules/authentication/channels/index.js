import email from "./email.channel.js";
import { authConfig } from "../config/auth.config.js";

// OTP channel registry.
// Future: sms.channel.js / whatsapp.channel.js banao (same contract),
// yahan jodo, aur .env mein AUTH_OTP_CHANNELS=email,sms likho.
// OTP service, controllers ya frontend flow badalna nahi padega.
const registry = {
  email,
  // sms,
  // whatsapp,
};

export const getChannel = (name) => {
  if (!authConfig.enabledChannels.includes(name)) return null;
  return registry[name] || null;
};

export const listEnabledChannels = () =>
  authConfig.enabledChannels.filter((name) => registry[name]);
