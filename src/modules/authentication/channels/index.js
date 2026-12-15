import email from "./email.channel.js";
import { sms, whatsapp } from "./phone.channels.js";

// OTP channel registry (pehchaan ka tareeka: email / mobile).
// Kaunse chalu hain aur kis provider se jaate hain: OTP settings (services/otpConfig.service.js) -
// Super Admin screen se (shop / global), warna .env AUTH_OTP_CHANNELS.
// Naya channel = same contract wali file + yahan ek entry. OTP service / controllers nahi badalte.
const registry = { email, sms, whatsapp };

export const CHANNEL_NAMES = Object.keys(registry);

export const getChannel = (name) => registry[name] || null;
