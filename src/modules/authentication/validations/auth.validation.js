// Har validator: (data) => { value, errors }
//   errors = { field: "ERROR_CODE" }  (frontend code se Hindi/English message dikhata hai)
// value mein sirf allowed fields jaati hain (extra fields chupchap hat jaati hain)

// Users / roles / permissions ke validators: access module mein.
import { str } from "../../../core/validation.js";

const CHANNELS = ["email", "sms", "whatsapp"];
export const THEMES = ["light", "dark", "system"];
export const LANGUAGES = ["en", "hi"];

export const requestOtpValidator = (data) => {
  const errors = {};
  const channel = str(data.channel) || "email";
  const identifier = str(data.identifier ?? data.email);

  if (!CHANNELS.includes(channel)) errors.channel = "CHANNEL_INVALID";
  if (!identifier) errors.identifier = "EMAIL_REQUIRED";
  else if (identifier.length > 254) errors.identifier = "EMAIL_INVALID";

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

export const profileValidator = (data) => {
  const errors = {};
  const name = str(data.name);
  if (name.length < 2 || name.length > 150) errors.name = "NAME_INVALID";
  return { value: { name }, errors };
};
