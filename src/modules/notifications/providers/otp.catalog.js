// OTP providers ki registry (Super Admin screen se chuna jaata hai; credentials DB mein encrypted).
// Naya provider (jaise MSG91, Gupshup) = registerOtpProvider("sms", { name, label, fields, build }) - baaki kuch nahi badalta.
//
// Contract:
//   name, label, devOnly? (production mein mana),
//   fields: [{ key, type: text|number|boolean|email|phone, required?, secret?, max?, pattern?, default? }]
//     secret: true -> encrypted, API se kabhi wapas nahi (sirf "saved ••••1234")
//   build({ config, secrets }) -> sender { name, isAvailable(), send({ channel, to, subject, message, highlight }), test() }
//
// "inherit" provider registry mein nahi: shop -> global settings, global -> .env (purana tareeka).
import { createMailer } from "../../../core/mailer.js";
import { EMAIL_RE, normalizePhone, str } from "../../../core/validation.js";
import consoleProvider from "./console.provider.js";
import { emailHtml } from "./smtp.provider.js";
import { makeTwilio } from "./twilio.provider.js";

const HOST_RE = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/i;

const smtp = {
  name: "smtp",
  label: "SMTP",
  fields: [
    { key: "host", type: "text", required: true, max: 253, pattern: HOST_RE },
    { key: "port", type: "number", required: true, min: 1, max: 65535, default: 465 },
    { key: "secure", type: "boolean", default: true },
    { key: "user", type: "text", required: true, max: 254 },
    { key: "password", type: "text", required: true, secret: true, max: 256 },
    { key: "fromEmail", type: "email", max: 254 },
    { key: "fromName", type: "text", max: 60 },
  ],
  build: ({ config, secrets }) => {
    const mailer = createMailer({ ...config, password: secrets.password });
    return {
      name: "smtp",
      isAvailable: () => Boolean(config.host && config.user && secrets.password),
      send: async ({ to, subject, message, highlight }) => {
        const info = await mailer.sendMail({ to, subject, text: message, html: emailHtml({ message, highlight }) });
        return { status: "SENT", providerMessageId: info?.messageId || null };
      },
      test: async () => {
        await mailer.verify();
        return { ok: true };
      },
    };
  },
};

const twilioFor = (channel) => ({
  name: "twilio",
  label: "Twilio",
  fields: [
    { key: "accountSid", type: "text", required: true, pattern: /^AC[0-9a-f]{32}$/i },
    { key: "from", type: "phone", required: true },
    { key: "authToken", type: "text", required: true, secret: true, min: 16, max: 128, pattern: /^[A-Za-z0-9]+$/ },
  ],
  build: ({ config, secrets }) => {
    const creds = () => ({ sid: config.accountSid, token: secrets.authToken, smsFrom: config.from, whatsappFrom: config.from });
    return makeTwilio(channel, creds, { statusCallback: false });
  },
});

const devConsole = {
  name: "console",
  label: "Console (development)",
  devOnly: true,
  fields: [],
  build: () => ({ ...consoleProvider, test: async () => ({ ok: true }) }),
};

const CATALOG = {
  email: [smtp, devConsole],
  sms: [twilioFor("sms"), devConsole],
  whatsapp: [twilioFor("whatsapp"), devConsole],
};

export const OTP_CHANNELS = Object.keys(CATALOG);
const production = () => process.env.NODE_ENV === "production";

/** Naya provider jodo (ya test mein nakli) */
export const registerOtpProvider = (channel, definition) => {
  const list = CATALOG[channel];
  if (!list) throw new Error(`Unknown OTP channel: ${channel}`);
  const at = list.findIndex((p) => p.name === definition.name);
  if (at >= 0) list[at] = definition;
  else list.push(definition);
};

export const getOtpProviderDefinition = (channel, name) => CATALOG[channel]?.find((p) => p.name === name) || null;

/** Screen ke liye: har channel ke providers + fields (secret fields ka sirf naam, value kabhi nahi) */
export const describeOtpProviders = () =>
  Object.fromEntries(
    OTP_CHANNELS.map((channel) => [
      channel,
      CATALOG[channel]
        .filter((p) => !(p.devOnly && production()))
        .map((p) => ({
          name: p.name,
          label: p.label,
          devOnly: Boolean(p.devOnly),
          fields: p.fields.map(({ key, type, required, secret, max, min, default: def }) => ({ key, type, required: Boolean(required), secret: Boolean(secret), max, min, default: def })),
        })),
    ])
  );

const readField = (field, raw) => {
  if (field.type === "boolean") {
    if (raw === undefined || raw === null || raw === "") return { value: field.default ?? false };
    if (typeof raw === "boolean") return { value: raw };
    if (raw === "true" || raw === "false") return { value: raw === "true" };
    return { error: "FIELD_INVALID" };
  }
  if (field.type === "number") {
    if (raw === undefined || raw === null || raw === "") return field.required && field.default === undefined ? { error: "FIELD_REQUIRED" } : { value: field.default ?? null };
    const n = Number(raw);
    if (!Number.isInteger(n) || (field.min !== undefined && n < field.min) || (field.max !== undefined && n > field.max)) return { error: "FIELD_INVALID" };
    return { value: n };
  }
  const s = str(typeof raw === "number" ? String(raw) : raw);
  if (!s) return field.required ? { error: "FIELD_REQUIRED" } : { value: null };
  if ((field.max && s.length > field.max) || (field.min && s.length < field.min)) return { error: "FIELD_INVALID" };
  if (field.type === "email") return EMAIL_RE.test(s) ? { value: s.toLowerCase() } : { error: "FIELD_INVALID" };
  if (field.type === "phone") {
    const phone = normalizePhone(s);
    return phone ? { value: phone } : { error: "FIELD_INVALID" };
  }
  if (field.pattern && !field.pattern.test(s)) return { error: "FIELD_INVALID" };
  return { value: s };
};

/**
 * Screen se aaye provider ke fields jaancho.
 *   input = { config: {...}, secrets: {...} } ; secret khaali = pehle se saved (savedSecrets) hi rakho
 * -> { config, secrets, errors: { "config.host": "FIELD_REQUIRED", "secrets.password": ... } }
 */
export const parseOtpProviderInput = (definition, input = {}, savedSecrets = {}) => {
  const errors = {};
  const config = {};
  const secrets = {};
  const rawConfig = input.config && typeof input.config === "object" ? input.config : {};
  const rawSecrets = input.secrets && typeof input.secrets === "object" ? input.secrets : {};
  for (const field of definition.fields) {
    if (field.secret) {
      const given = str(rawSecrets[field.key]);
      if (!given) {
        if (savedSecrets[field.key]) secrets[field.key] = savedSecrets[field.key];
        else if (field.required) errors[`secrets.${field.key}`] = "FIELD_REQUIRED";
        continue;
      }
      const { value, error } = readField({ ...field, type: "text" }, given);
      if (error) errors[`secrets.${field.key}`] = error;
      else secrets[field.key] = value;
      continue;
    }
    const { value, error } = readField(field, rawConfig[field.key]);
    if (error) errors[`config.${field.key}`] = error;
    else if (value !== null && value !== undefined) config[field.key] = value;
  }
  return { config, secrets, errors };
};

/** Saved config + secrets se sender (devOnly production mein null) */
export const buildOtpSender = (channel, name, { config = {}, secrets = {} } = {}) => {
  const definition = getOtpProviderDefinition(channel, name);
  if (!definition || (definition.devOnly && production())) return null;
  const sender = definition.build({ config, secrets });
  return sender.isAvailable() ? sender : null;
};
