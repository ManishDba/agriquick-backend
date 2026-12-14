import { str, optionalId, isId, pageParams, parseDate, EMAIL_RE, normalizePhone } from "../../../core/validation.js";
import { PLAN_KEYS, PLAN_STATUSES, ANNOUNCE_ROLES, ANNOUNCE_CHANNELS, LIMITS } from "../config/platform.options.js";

export const generalValidator = (data) => {
  const errors = {};
  const value = {};
  if (data.platformName !== undefined) {
    value.platformName = str(data.platformName);
    if (!value.platformName || value.platformName.length > 80) errors.platformName = "NAME_INVALID";
  }
  if (data.supportEmail !== undefined) {
    value.supportEmail = str(data.supportEmail).toLowerCase();
    if (value.supportEmail && !EMAIL_RE.test(value.supportEmail)) errors.supportEmail = "EMAIL_INVALID";
  }
  if (data.supportPhone !== undefined) {
    const raw = str(data.supportPhone);
    value.supportPhone = raw ? normalizePhone(raw) : "";
    if (raw && !value.supportPhone) errors.supportPhone = "PHONE_INVALID";
  }
  if (data.defaultLanguage !== undefined) {
    value.defaultLanguage = str(data.defaultLanguage);
    if (!["hi", "en"].includes(value.defaultLanguage)) errors.defaultLanguage = "LANGUAGE_INVALID";
  }
  if (data.allowShopSelfSignup !== undefined) {
    if (typeof data.allowShopSelfSignup !== "boolean") errors.allowShopSelfSignup = "VALUE_INVALID";
    else value.allowShopSelfSignup = data.allowShopSelfSignup;
  }
  if (data.maintenanceMessage !== undefined) {
    value.maintenanceMessage = str(data.maintenanceMessage);
    if (value.maintenanceMessage.length > LIMITS.text) errors.maintenanceMessage = "TEXT_TOO_LONG";
  }
  if (!Object.keys(value).length && !Object.keys(errors).length) errors.platformName = "NOTHING_TO_UPDATE";
  return { value, errors };
};

export const moduleValidator = (data) => (typeof data.enabled === "boolean" ? { value: { enabled: data.enabled }, errors: {} } : { value: {}, errors: { enabled: "VALUE_INVALID" } });

export const planValidator = (data) => {
  const errors = {};
  const value = {};
  if (data.plan !== undefined) {
    if (!PLAN_KEYS.includes(data.plan)) errors.plan = "PLAN_INVALID";
    else value.plan = data.plan;
  }
  if (data.planStatus !== undefined) {
    if (!PLAN_STATUSES.includes(data.planStatus)) errors.planStatus = "PLAN_STATUS_INVALID";
    else value.planStatus = data.planStatus;
  }
  if (data.planExpiresAt !== undefined) {
    if (data.planExpiresAt === null || data.planExpiresAt === "") value.planExpiresAt = null;
    else {
      const d = parseDate(data.planExpiresAt);
      if (!d) errors.planExpiresAt = "DATE_INVALID";
      else value.planExpiresAt = new Date(`${d}T23:59:59+05:30`);
    }
  }
  if (!Object.keys(value).length && !Object.keys(errors).length) errors.plan = "NOTHING_TO_UPDATE";
  return { value, errors };
};

export const announcementValidator = (data) => {
  const errors = {};
  const title = str(data.title);
  if (!title) errors.title = "TITLE_REQUIRED";
  else if (title.length > LIMITS.title) errors.title = "TITLE_TOO_LONG";
  const message = typeof data.message === "string" ? data.message.trim() : "";
  if (!message) errors.message = "MESSAGE_REQUIRED";
  else if (message.length > LIMITS.message) errors.message = "MESSAGE_TOO_LONG";
  const roles = Array.isArray(data.roles) ? [...new Set(data.roles)] : [];
  if (!roles.length || roles.some((r) => !ANNOUNCE_ROLES.includes(r))) errors.roles = "ROLES_INVALID";
  const channels = Array.isArray(data.channels) && data.channels.length ? [...new Set(data.channels)] : ["IN_APP"];
  if (channels.some((c) => !ANNOUNCE_CHANNELS.includes(c))) errors.channels = "CHANNEL_INVALID";
  const shopId = optionalId(data.shopId);
  if (shopId !== null && !isId(shopId)) errors.shopId = "INVALID_ID";
  return { value: { title, message, roles, channels, shopId }, errors };
};

export const pageQuery = (data) => ({ value: pageParams(data, { defaultLimit: 20, maxLimit: 100 }), errors: {} });
