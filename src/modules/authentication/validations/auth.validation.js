// Har validator: (data) => { value, errors }
//   errors = { field: "ERROR_CODE" }  (frontend code se Hindi/English message dikhata hai)
// value mein sirf allowed fields jaati hain (extra fields chupchap hat jaati hain)

// Users / roles / permissions ke validators: access module mein.
import { str, normalizePhone } from "../../../core/validation.js";

const CHANNELS = ["email", "sms", "whatsapp"];
export const THEMES = ["light", "dark", "system"];
export const LANGUAGES = ["en", "hi"];

export const requestOtpValidator = (data) => {
  const errors = {};
  const channel = str(data.channel) || "email";
  const identifier = str(data.identifier ?? data.email);

  if (!CHANNELS.includes(channel)) errors.channel = "CHANNEL_INVALID";
  const phone = channel === "sms" || channel === "whatsapp";
  if (!identifier) errors.identifier = phone ? "PHONE_REQUIRED" : "EMAIL_REQUIRED";
  else if (identifier.length > 254) errors.identifier = phone ? "PHONE_INVALID" : "EMAIL_INVALID";

  // Optional: OTP email / naye account ki bhasha
  const language = LANGUAGES.includes(data.language) ? data.language : undefined;

  return { value: { channel, identifier, language }, errors };
};

export const verifyOtpValidator = (data) => {
  const { value, errors } = requestOtpValidator(data);
  const code = str(data.code);
  if (!/^\d{6}$/.test(code)) errors.code = "OTP_FORMAT";
  return { value: { ...value, code }, errors };
};

/** Google button ka ID token (JWT) */
export const googleLoginValidator = (data) => {
  const credential = str(data.credential);
  const errors = {};
  if (!credential || credential.length > 4096) errors.credential = "GOOGLE_TOKEN_INVALID";
  const language = LANGUAGES.includes(data.language) ? data.language : undefined;
  return { value: { credential, language }, errors };
};

// Kam se kam ek: themePreference ya language
export const preferencesValidator = (data) => {
  const errors = {};
  const value = {};
  if (data.themePreference !== undefined) {
    if (THEMES.includes(data.themePreference)) value.themePreference = data.themePreference;
    else errors.themePreference = "THEME_INVALID";
  }
  if (data.language !== undefined) {
    if (LANGUAGES.includes(data.language)) value.language = data.language;
    else errors.language = "LANGUAGE_INVALID";
  }
  if (!Object.keys(value).length && !Object.keys(errors).length) errors.preferences = "PREFERENCES_EMPTY";
  return { value, errors };
};

/** { name?, phone? } - phone khaali = hatao */
export const profileValidator = (data) => {
  const errors = {};
  const value = {};
  if (data.name !== undefined || data.phone === undefined) {
    value.name = str(data.name);
    if (value.name.length < 2 || value.name.length > 150) errors.name = "NAME_INVALID";
  }
  if (data.phone !== undefined) {
    const raw = str(data.phone);
    value.phone = raw ? normalizePhone(raw) : null;
    if (raw && !value.phone) errors.phone = "PHONE_INVALID";
  }
  return { value, errors };
};

// ---------- OTP settings (Super Admin) ----------
const OTP_CHANNELS = CHANNELS;
const optionalShopId = (raw, errors) => {
  if (raw === undefined || raw === null || raw === "") return null;
  const id = Number(raw);
  if (!Number.isInteger(id) || id < 1) errors.shopId = "SHOP_INVALID";
  return id;
};
const readProviders = (raw, errors) => {
  if (raw === undefined) return undefined;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    errors.providers = "PROVIDERS_INVALID";
    return undefined;
  }
  const out = {};
  for (const [channel, value] of Object.entries(raw)) {
    if (!OTP_CHANNELS.includes(channel)) continue;
    if (!value || typeof value !== "object") {
      errors[`providers.${channel}`] = "PROVIDERS_INVALID";
      continue;
    }
    out[channel] = { provider: str(value.provider) || "inherit", config: value.config, secrets: value.secrets };
  }
  return out;
};

/** PUT /auth/otp-settings: { shopId?, inheritGlobal?, enabledChannels, preferredChannel, fallbackChannel?, providers? } */
export const otpSettingsValidator = (data) => {
  const errors = {};
  const shopId = optionalShopId(data.shopId, errors);
  const inheritGlobal = shopId ? data.inheritGlobal === true : false;
  const providers = readProviders(data.providers, errors);
  if (inheritGlobal) return { value: { shopId, inheritGlobal, enabledChannels: [], preferredChannel: "email", fallbackChannel: null, providers }, errors };

  const list = Array.isArray(data.enabledChannels) ? [...new Set(data.enabledChannels.map(str))] : null;
  if (!list || !list.length) errors.enabledChannels = "CHANNELS_REQUIRED";
  else if (list.some((c) => !OTP_CHANNELS.includes(c))) errors.enabledChannels = "CHANNEL_INVALID";
  const enabledChannels = (list || []).filter((c) => OTP_CHANNELS.includes(c));

  const preferredChannel = str(data.preferredChannel) || enabledChannels[0] || "";
  if (!enabledChannels.includes(preferredChannel)) errors.preferredChannel = "PREFERRED_NOT_ENABLED";
  const fallbackChannel = str(data.fallbackChannel) || null;
  if (fallbackChannel && !enabledChannels.includes(fallbackChannel)) errors.fallbackChannel = "FALLBACK_NOT_ENABLED";
  else if (fallbackChannel && fallbackChannel === preferredChannel) errors.fallbackChannel = "FALLBACK_SAME";

  return { value: { shopId, inheritGlobal, enabledChannels, preferredChannel, fallbackChannel, providers }, errors };
};

export const otpSettingsQuery = (data) => {
  const errors = {};
  return { value: { shopId: optionalShopId(data.shopId, errors) }, errors };
};

/** Test connection / test OTP: { shopId?, channel, provider?, config?, secrets?, to? } */
const otpTestBase = (data, errors) => {
  const channel = str(data.channel);
  if (!OTP_CHANNELS.includes(channel)) errors.channel = "CHANNEL_INVALID";
  const provider = data.provider === undefined || data.provider === null || data.provider === "" ? undefined : str(data.provider);
  return {
    shopId: optionalShopId(data.shopId, errors),
    channel,
    ...(provider ? { provider, config: data.config && typeof data.config === "object" ? data.config : {}, secrets: data.secrets && typeof data.secrets === "object" ? data.secrets : {} } : {}),
  };
};

export const otpTestConnectionValidator = (data) => {
  const errors = {};
  return { value: otpTestBase(data, errors), errors };
};

export const otpTestSendValidator = (data) => {
  const errors = {};
  const value = otpTestBase(data, errors);
  const to = str(data.to);
  if (!to) errors.to = value.channel === "email" ? "EMAIL_REQUIRED" : "PHONE_REQUIRED";
  else if (to.length > 254) errors.to = "FIELD_INVALID";
  return { value: { ...value, to }, errors };
};
