import { getChannel, CHANNEL_NAMES } from "../channels/index.js";
import { getEffectiveOtpConfig } from "./otpConfig.service.js";
import { authConfig } from "../config/auth.config.js";

// Login ke alawa ek-baar ke code (jaise delivery OTP) user tak pahunchana - wahi OTP settings (shop -> global -> .env),
// wahi providers, wahi "sensitive" itihaas (code kabhi save / log nahi). Kram: shop ka pehla (preferred) channel,
// fallback, phir baaki. Jis channel ka pata (mobile / email) ya provider na ho, use chhod do.

const maskTo = (to) => {
  const [name, domain] = String(to).split("@");
  return domain ? `${name.slice(0, 2)}***@${domain}` : `****${String(to).slice(-4)}`;
};

/**
 * targets: { sms, whatsapp, email } (kachcha pata; normalize yahan). -> { via, destination } ya null (kahin nahi gaya).
 * Development (OTP_DEV_CONSOLE): kahin na jaye to code sirf server terminal mein -> { via: "console" }.
 */
export const sendCodeToUser = async ({ shopId, targets, code, event, vars = {}, language, userId = null, label = "code" }) => {
  const config = await getEffectiveOtpConfig(shopId);
  const order = [...new Set([config.preferredChannel, config.fallbackChannel, ...CHANNEL_NAMES].filter(Boolean))];
  for (const name of order) {
    const channel = getChannel(name);
    const raw = targets[name];
    if (!channel || !raw) continue;
    const to = channel.normalize(raw);
    if (!channel.isValidIdentifier(to)) continue;
    const { sender } = config.resolve(name);
    if (!sender) continue;
    try {
      await channel.send({ to, code, language, userId, shopId: shopId || null, provider: sender, event, vars });
      return { via: name, destination: maskTo(to) };
    } catch (error) {
      console.error(`[${label}] send failed (${name}):`, error.message.split("\n")[0]);
    }
  }
  if (authConfig.otp.devConsoleFallback) {
    // Sirf development: asli code server terminal mein (response / DB mein kabhi nahi)
    console.warn(`[${label}][DEV] code for user ${userId}: ${code}`);
    return { via: "console", destination: null };
  }
  return null;
};
