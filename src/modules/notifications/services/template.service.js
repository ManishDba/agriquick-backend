import AppError from "../../../core/AppError.js";
import { isPlatform } from "../../authentication/index.js";
import { NotificationTemplate } from "../models/index.js";
import { EVENTS, TEMPLATES, REASONS, METHODS, MONEY_VARS, DATE_VARS, eventOf } from "../config/notification.templates.js";
import { CHANNELS, LOCALES, DEFAULT_LOCALE, TEMPLATE_LIMITS } from "../config/notification.options.js";

// Sandesh banana: code ka default -> admin ka badla (DB) -> {variables} bhar kar.
// DB overrides chhota table: memory mein 30 second (badalne par isi server mein turant naya).

const CACHE_MS = 30_000;
let cache = { at: 0, map: null };

const cacheKey = (key, channel, locale) => `${key}|${channel}|${locale}`;
const loadOverrides = async () => {
  if (cache.map && Date.now() - cache.at < CACHE_MS) return cache.map;
  const rows = await NotificationTemplate.findAll();
  cache = { at: Date.now(), map: new Map(rows.map((r) => [cacheKey(r.key, r.channel, r.locale), r])) };
  return cache.map;
};
const clearCache = () => {
  cache = { at: 0, map: null };
};

export const pickLocale = (value) => (LOCALES.includes(value) ? value : DEFAULT_LOCALE);

// ---------- variables bharna ----------
const rupees = (v, locale) => {
  const n = Number(v) || 0;
  const digits = Number.isInteger(n) ? 0 : 2; // ₹900, ₹900.50
  return new Intl.NumberFormat(locale === "hi" ? "hi-IN" : "en-IN", { style: "currency", currency: "INR", minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n);
};
const dateText = (iso, locale) => {
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(String(iso)) ? `${iso}T00:00:00Z` : iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return new Intl.DateTimeFormat(locale === "hi" ? "hi-IN" : "en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(d);
};

const formatValue = (name, value, locale) => {
  if (value === null || value === undefined || value === "") return "";
  if (MONEY_VARS.includes(name)) return rupees(value, locale);
  if (DATE_VARS.includes(name)) return dateText(value, locale);
  if (name === "reason") return REASONS[locale]?.[value] || REASONS.en[value] || String(value);
  if (name === "method") return METHODS[locale]?.[value] || String(value);
  return String(value);
};

/** "{naam}" bharo; jis line ke saare variables khaali hon (jaise "Reason: {reason}", "{note}") wo line hata do */
export const fill = (text, vars, locale) =>
  String(text || "")
    .split("\n")
    .map((line) => {
      const names = [...line.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
      const values = Object.fromEntries(names.map((name) => [name, formatValue(name, vars[name], locale)]));
      if (names.length && names.every((name) => !values[name])) return null;
      return line.replace(/\{(\w+)\}/g, (_, name) => values[name]).replace(/[ \t]{2,}/g, " ");
    })
    .filter((line) => line !== null)
    .join("\n")
    .trim();

// ---------- template dhoondhna ----------
const defaultFor = (key, channel, locale) => {
  const t = TEMPLATES[key];
  if (!t) return null;
  const base = t[locale] || t[DEFAULT_LOCALE];
  if (channel === "SMS" || channel === "WHATSAPP") {
    const smsBodyOnly = key.startsWith("khata.reminder"); // poora sandesh body mein hi
    return { title: base.title, body: base.sms ?? (smsBodyOnly ? base.body : `${base.title}\n${base.body}`) };
  }
  return { title: base.title, body: base.body };
};

/** { title, body, active, custom } is key + raasta + bhasha ke liye (null = aisa template nahi) */
export const resolveTemplate = async (key, channel, locale) => {
  const def = defaultFor(key, channel, locale);
  if (!def) return null;
  const row = (await loadOverrides()).get(cacheKey(key, channel, locale));
  if (row) return { title: row.title, body: row.body, active: row.active, custom: true };
  return { ...def, active: TEMPLATES[key].channels.includes(channel), custom: false };
};

/** Bana hua sandesh: { title, body } */
export const renderTemplate = async (key, channel, locale, vars = {}) => {
  const tpl = await resolveTemplate(key, channel, locale);
  if (!tpl) return null;
  return { title: fill(tpl.title, vars, locale), body: fill(tpl.body, vars, locale), active: tpl.active };
};

/** Template key: event.VARIANT ho to wahi, warna event */
export const templateKeyFor = (event, variant) => (variant && TEMPLATES[`${event}.${variant}`] ? `${event}.${variant}` : TEMPLATES[event] ? event : null);

// ---------- admin: dekhna / badalna (sirf platform) ----------
const assertPlatform = (actor) => {
  if (!isPlatform(actor)) throw new AppError("You do not have permission to do this", 403, { code: "PERMISSION_DENIED" });
};
const fieldError = (code, path, params) => {
  const err = new AppError(code, 400, { code, params });
  err.details = { [path]: code };
  return err;
};
const assertKnown = (key, channel, locale) => {
  if (!TEMPLATES[key]) throw new AppError("Template not found", 404, { code: "TEMPLATE_NOT_FOUND" });
  if (!CHANNELS.includes(channel)) throw fieldError("CHANNEL_INVALID", "channel");
  if (locale !== undefined && !LOCALES.includes(locale)) throw fieldError("LOCALE_INVALID", "locale");
};

/** Saare templates: shreni, variables, har raaste ki haalat + dono bhashaon ka text */
export const listTemplates = async (actor) => {
  assertPlatform(actor);
  const templates = [];
  for (const key of Object.keys(TEMPLATES)) {
    const event = eventOf(key);
    const channels = [];
    for (const channel of CHANNELS) {
      if (EVENTS[event].sensitive && channel === "IN_APP") continue; // OTP app ke andar kabhi nahi
      const locales = {};
      for (const locale of LOCALES) locales[locale] = await resolveTemplate(key, channel, locale);
      channels.push({ channel, active: locales[DEFAULT_LOCALE].active, custom: LOCALES.some((l) => locales[l].custom), locales });
    }
    templates.push({ key, event, category: EVENTS[event].category, variables: EVENTS[event].vars, mandatory: Boolean(EVENTS[event].sensitive), channels });
  }
  return { templates, channels: CHANNELS, locales: LOCALES };
};

const checkText = (key, channel, { title, body }) => {
  const event = eventOf(key);
  const allowed = EVENTS[event].vars;
  for (const [path, text] of [["title", title], ["body", body]]) {
    for (const [, name] of String(text).matchAll(/\{(\w+)\}/g)) {
      if (!allowed.includes(name)) throw fieldError("TEMPLATE_VARIABLE_UNKNOWN", path, { name });
    }
  }
  const limit = channel === "SMS" || channel === "WHATSAPP" ? TEMPLATE_LIMITS.smsBody : TEMPLATE_LIMITS.body;
  if (String(body).length > limit) throw fieldError("TEMPLATE_TOO_LONG", "body", { max: limit });
  if (EVENTS[event].sensitive && !String(body).includes("{code}")) throw fieldError("TEMPLATE_CODE_REQUIRED", "body");
};

/** Ek bhasha ka text badlo (+ raasta chalu / band). OTP ka raasta band nahi hota. */
export const saveTemplate = async (actor, { key, channel, locale, title, body, active }) => {
  assertPlatform(actor);
  assertKnown(key, channel, locale);
  checkText(key, channel, { title, body });
  const current = await resolveTemplate(key, channel, locale);
  const nextActive = EVENTS[eventOf(key)].sensitive ? true : active ?? current.active;
  const [row] = await NotificationTemplate.findOrBuild({ where: { key, channel, locale } });
  await row.set({ title, body, active: nextActive, updatedBy: actor.id }).save();
  clearCache();
  // Raasta chalu / band dono bhashaon mein ek jaisa
  if (nextActive !== current.active) await setActive(actor, { key, channel, active: nextActive });
  clearCache();
  return (await listTemplates(actor)).templates.find((t) => t.key === key);
};

/** Raasta chalu / band (sab bhashaon mein; text jaisa hai waisa) */
export const setActive = async (actor, { key, channel, active }) => {
  assertPlatform(actor);
  assertKnown(key, channel);
  if (EVENTS[eventOf(key)].sensitive && !active) throw fieldError("TEMPLATE_MANDATORY", "active");
  for (const locale of LOCALES) {
    const current = await resolveTemplate(key, channel, locale);
    const [row] = await NotificationTemplate.findOrBuild({ where: { key, channel, locale } });
    await row.set({ title: current.title, body: current.body, active, updatedBy: actor.id }).save();
  }
  clearCache();
  return (await listTemplates(actor)).templates.find((t) => t.key === key);
};

/** Wapas code ka default (ek bhasha, ya locale na ho to sab) */
export const resetTemplate = async (actor, { key, channel, locale }) => {
  assertPlatform(actor);
  assertKnown(key, channel, locale);
  await NotificationTemplate.destroy({ where: { key, channel, ...(locale ? { locale } : {}) } });
  clearCache();
  return (await listTemplates(actor)).templates.find((t) => t.key === key);
};

/** Bina save kiye dekhna: namoona data se bhara text */
export const previewTemplate = async (actor, { key, channel, locale, title, body }) => {
  assertPlatform(actor);
  assertKnown(key, channel, locale);
  checkText(key, channel, { title, body });
  const sample = EVENTS[eventOf(key)].sample;
  return { title: fill(title, sample, locale), body: fill(body, sample, locale) };
};

export { clearCache as clearTemplateCache };
