// Notification validators: (data) => { value, errors }
import { str, pageParams, optionalId } from "../../../core/validation.js";
import { CATEGORIES, CATEGORY_KEYS, CHANNELS, LOCALES, DELIVERY_STATUSES, TEMPLATE_LIMITS } from "../config/notification.options.js";

const LIST_STATUSES = ["unread", "read"];

/** ?status=unread|read&category=orders (purana ?unreadOnly=true bhi) */
export const listQuery = (data) => {
  const errors = {};
  const unreadOnly = data.unreadOnly === "true" || data.unreadOnly === "1";
  const status = str(data.status) || (unreadOnly ? "unread" : null);
  if (status && !LIST_STATUSES.includes(status)) errors.status = "STATUS_INVALID";
  const category = str(data.category) || null;
  if (category && !CATEGORIES[category]) errors.category = "CATEGORY_INVALID";
  return { value: { status, category, ...pageParams(data, { defaultLimit: 20, maxLimit: 50 }) }, errors };
};

export const readAllBody = (data) => {
  const category = str(data.category) || null;
  return { value: { category }, errors: category && !CATEGORIES[category] ? { category: "CATEGORY_INVALID" } : {} };
};

/** { language?, categories?: { orders: { SMS: false } } } */
export const preferencesBody = (data) => {
  const errors = {};
  const value = {};
  if (data.language !== undefined) {
    value.language = str(data.language);
    if (!LOCALES.includes(value.language)) errors.language = "LANGUAGE_INVALID";
  }
  if (data.categories !== undefined) {
    if (!data.categories || typeof data.categories !== "object" || Array.isArray(data.categories)) errors.categories = "PREFERENCES_INVALID";
    else {
      value.categories = {};
      for (const [cat, chans] of Object.entries(data.categories)) {
        const path = `categories.${cat}`;
        if (!CATEGORY_KEYS.includes(cat)) errors[path] = "CATEGORY_INVALID";
        else if (!chans || typeof chans !== "object" || Array.isArray(chans)) errors[path] = "PREFERENCES_INVALID";
        else {
          value.categories[cat] = {};
          for (const [ch, on] of Object.entries(chans)) {
            if (!CHANNELS.includes(ch)) errors[`${path}.${ch}`] = "CHANNEL_INVALID";
            else if (typeof on !== "boolean") errors[`${path}.${ch}`] = "PREFERENCES_INVALID";
            else if (CATEGORIES[cat].mandatory && !on) errors[`${path}.${ch}`] = "PREFERENCE_MANDATORY";
            else value.categories[cat][ch] = on;
          }
        }
      }
    }
  }
  if (!Object.keys(value).length && !Object.keys(errors).length) errors.categories = "PREFERENCES_INVALID";
  return { value, errors };
};

// ---------- templates (admin) ----------
const readTemplateRef = (data, errors, { needLocale }) => {
  const key = str(data.key);
  const channel = str(data.channel).toUpperCase();
  const locale = str(data.locale) || undefined;
  if (!key) errors.key = "TEMPLATE_NOT_FOUND";
  if (!CHANNELS.includes(channel)) errors.channel = "CHANNEL_INVALID";
  if ((needLocale || locale !== undefined) && !LOCALES.includes(locale)) errors.locale = "LOCALE_INVALID";
  return { key, channel, locale };
};

const readText = (data, errors) => {
  const title = str(data.title);
  const body = typeof data.body === "string" ? data.body.replace(/\r\n/g, "\n").trim() : "";
  if (!title) errors.title = "TITLE_REQUIRED";
  else if (title.length > TEMPLATE_LIMITS.title) errors.title = "TITLE_TOO_LONG";
  if (!body) errors.body = "BODY_REQUIRED";
  else if (body.length > TEMPLATE_LIMITS.body) errors.body = "TEMPLATE_TOO_LONG";
  return { title, body };
};

/** PUT /templates: { key, channel, locale, title, body, active? } */
export const templateBody = (data) => {
  const errors = {};
  const value = { ...readTemplateRef(data, errors, { needLocale: true }), ...readText(data, errors) };
  if (data.active !== undefined) {
    if (typeof data.active !== "boolean") errors.active = "ACTIVE_INVALID";
    else value.active = data.active;
  }
  return { value, errors };
};

/** PATCH /templates/active: { key, channel, active } */
export const templateActiveBody = (data) => {
  const errors = {};
  const value = readTemplateRef(data, errors, { needLocale: false });
  delete value.locale;
  if (typeof data.active !== "boolean") errors.active = "ACTIVE_INVALID";
  else value.active = data.active;
  return { value, errors };
};

/** POST /templates/reset: { key, channel, locale? } */
export const templateResetBody = (data) => {
  const errors = {};
  return { value: readTemplateRef(data, errors, { needLocale: false }), errors };
};

/** POST /templates/preview: { key, channel, locale, title, body } */
export const templatePreviewBody = (data) => {
  const errors = {};
  return { value: { ...readTemplateRef(data, errors, { needLocale: true }), ...readText(data, errors) }, errors };
};

// ---------- outbox (admin) ----------
export const deliveriesQuery = (data) => {
  const errors = {};
  const status = str(data.status) || null;
  if (status && !DELIVERY_STATUSES.includes(status)) errors.status = "STATUS_INVALID";
  const channel = str(data.channel).toUpperCase() || null;
  if (channel && !CHANNELS.includes(channel)) errors.channel = "CHANNEL_INVALID";
  const category = str(data.category) || null;
  if (category && !CATEGORIES[category]) errors.category = "CATEGORY_INVALID";
  const event = str(data.event).slice(0, 60) || null;
  const shopId = optionalId(data.shopId);
  if (shopId !== null && !(Number.isInteger(shopId) && shopId > 0)) errors.shopId = "INVALID_ID";
  return { value: { status, channel, category, event, shopId, ...pageParams(data, { defaultLimit: 20, maxLimit: 100 }) }, errors };
};
