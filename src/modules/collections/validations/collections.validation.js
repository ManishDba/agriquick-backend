// Collections validators: (data) => { value, errors }
import { str, optionalId, isId, pageParams, parseDate } from "../../../core/validation.js";
import { HISTORY_STATUSES, HISTORY_SOURCES, HISTORY_METHODS, DUE_FILTERS, CHANNELS, REMINDER_STATUSES, REMINDER_REASONS, LANGUAGES, LIMITS } from "../config/collections.options.js";

const pick = (data, field, list, code, errors) => {
  const v = str(data[field]);
  if (v && !list.includes(v)) errors[field] = code;
  return v || null;
};
const readId = (data, field, code, errors) => {
  const id = optionalId(data[field]);
  if (id !== null && !isId(id)) errors[field] = code;
  return id;
};
const readRange = (data, errors) => {
  const from = data.from ? parseDate(data.from) : null;
  if (data.from && !from) errors.from = "DATE_INVALID";
  const to = data.to ? parseDate(data.to) : null;
  if (data.to && !to) errors.to = "DATE_INVALID";
  if (from && to && from > to) errors.to = "DATE_RANGE_INVALID";
  return { from, to };
};

/** GET /history (+ /history/report): date, customer, method, status, source, khoj, shop */
export const historyQuery = (data) => {
  const errors = {};
  const search = str(data.search);
  if (search.length > 100) errors.search = "SEARCH_TOO_LONG";
  const value = {
    search: search || null,
    status: pick(data, "status", HISTORY_STATUSES, "STATUS_INVALID", errors),
    method: pick(data, "method", HISTORY_METHODS, "PAYMENT_METHOD_INVALID", errors),
    source: pick(data, "source", HISTORY_SOURCES, "SOURCE_INVALID", errors),
    customerId: readId(data, "customerId", "CUSTOMER_INVALID", errors),
    accountId: readId(data, "accountId", "KHATA_INVALID", errors),
    shopId: readId(data, "shopId", "SHOP_INVALID", errors),
    ...readRange(data, errors),
    ...pageParams(data),
    download: data.download === "1",
  };
  return { value, errors };
};

/** GET /dues */
export const duesQuery = (data) => {
  const errors = {};
  const search = str(data.search);
  if (search.length > 100) errors.search = "SEARCH_TOO_LONG";
  const filter = pick(data, "filter", DUE_FILTERS, "FILTER_INVALID", errors) || "all";
  const within = data.withinDays === undefined || data.withinDays === "" ? 7 : Number(data.withinDays);
  if (!Number.isInteger(within) || within < 0 || within > 90) errors.withinDays = "WITHIN_DAYS_INVALID";
  return { value: { search: search || null, filter, withinDays: within, shopId: readId(data, "shopId", "SHOP_INVALID", errors), ...pageParams(data) }, errors };
};

/** POST /reminders: { accountId, channels: [...], note? } */
export const sendValidator = (data) => {
  const errors = {};
  const accountId = optionalId(data.accountId);
  if (!isId(accountId)) errors.accountId = "KHATA_INVALID";
  const channels = Array.isArray(data.channels) ? [...new Set(data.channels.map((c) => str(c)))] : [];
  if (!channels.length) errors.channels = "CHANNELS_REQUIRED";
  else if (channels.some((c) => !CHANNELS.includes(c))) errors.channels = "CHANNEL_INVALID";
  const note = str(data.note);
  if (note.length > LIMITS.note) errors.note = "TEXT_TOO_LONG";
  return { value: { accountId, channels, note: note || null }, errors };
};

export const previewQuery = (data) => {
  const errors = {};
  const accountId = optionalId(data.accountId);
  if (!isId(accountId)) errors.accountId = "KHATA_INVALID";
  return { value: { accountId }, errors };
};

/** GET /reminders: itihaas */
export const remindersQuery = (data) => {
  const errors = {};
  const value = {
    accountId: readId(data, "accountId", "KHATA_INVALID", errors),
    status: pick(data, "status", REMINDER_STATUSES, "STATUS_INVALID", errors),
    channel: pick(data, "channel", CHANNELS, "CHANNEL_INVALID", errors),
    reason: pick(data, "reason", REMINDER_REASONS, "REASON_INVALID", errors),
    shopId: readId(data, "shopId", "SHOP_INVALID", errors),
    ...readRange(data, errors),
    ...pageParams(data),
  };
  return { value, errors };
};

export const shopQuery = (data) => {
  const errors = {};
  return { value: { shopId: readId(data, "shopId", "SHOP_INVALID", errors) }, errors };
};

/** PUT /reminders/settings */
export const settingsValidator = (data) => {
  const errors = {};
  const value = { shopId: readId(data, "shopId", "SHOP_INVALID", errors) };
  if (data.channels !== undefined) {
    const channels = Array.isArray(data.channels) ? [...new Set(data.channels.map((c) => str(c)))] : null;
    if (!channels || channels.some((c) => !CHANNELS.includes(c))) errors.channels = "CHANNEL_INVALID";
    else value.channels = channels;
  }
  if (data.autoEnabled !== undefined) {
    if (typeof data.autoEnabled !== "boolean") errors.autoEnabled = "VALUE_INVALID";
    else value.autoEnabled = data.autoEnabled;
  }
  const int = (field, min, max, code) => {
    if (data[field] === undefined) return;
    const n = Number(data[field]);
    if (!Number.isInteger(n) || n < min || n > max) errors[field] = code;
    else value[field] = n;
  };
  int("beforeDueDays", 0, LIMITS.beforeDueDays, "BEFORE_DUE_DAYS_INVALID");
  int("overdueEveryDays", 1, LIMITS.overdueEveryDays, "OVERDUE_EVERY_DAYS_INVALID");
  if (data.language !== undefined) {
    if (!LANGUAGES.includes(data.language)) errors.language = "LANGUAGE_INVALID";
    else value.language = data.language;
  }
  if (Object.keys(value).length === 1 && !Object.keys(errors).length) errors.body = "UPDATE_EMPTY";
  return { value, errors };
};
