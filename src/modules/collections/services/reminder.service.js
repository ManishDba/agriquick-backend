import { Op, UniqueConstraintError } from "sequelize";
import AppError from "../../../core/AppError.js";
import { isFeatureEnabled } from "../../../config/features.js";
import { Reminder, ReminderSetting } from "../models/index.js";
import { KhataAccount } from "../../khata/models/index.js";
import { loadAccountViews } from "../../khata/index.js";
import { Shop, resolveActorShop } from "../../shops/index.js";
import { User, isPlatform } from "../../authentication/index.js";
import { todayInIndia } from "../../invoices/services/invoiceMath.js";
import { addDays } from "../../khata/services/khataMath.js";
import { getChannelProvider, channelAvailability, renderTemplate, sendNotification, userChannels, isAllowed, handleTwilioCallback as notifyTwilioCallback } from "../../notifications/index.js";
import { twilioCallbackUrl } from "../../notifications/providers/twilio.provider.js";
import { CHANNELS, DEFAULT_SETTINGS, AUTO_HOURS } from "../config/collections.options.js";

// Due reminders (WhatsApp / SMS / Email). Paisa / ledger nahi chhuta: sirf sandesh + itihaas.
// Dohraav nahi: har reminder ki unique dedupeKey; bhejne se PEHLE row (QUEUED) -> ek saath do baar bhi ek hi.
// Network (provider) call row banne ke BAAD, transaction ke bahar; nateeja row par (SENT / FAILED / QUEUED).
// Sandesh notifications ke templates se (khata.reminder.*, admin badal sakta hai); providers bhi wahi (poore app ke).
// Customer ki pasand: khata shreni mein jo raasta band kiya, us par reminder nahi. App ke andar bhi suchna (bell).

const money = (v) => Math.round(Number(v || 0) * 100) / 100;
const fieldError = (status, code, path, params) => {
  const err = new AppError(code, status, { code, params });
  err.details = { [path]: code };
  return err;
};

const isManager = (actor) => isPlatform(actor) || (actor.role.scope === "shop" && actor.permissions.includes("reminder.send"));

// ---------- settings ----------
const settingsFor = async (shopId) => {
  const row = await ReminderSetting.findByPk(shopId);
  const s = row ? row.get({ plain: true }) : { ...DEFAULT_SETTINGS, shopId };
  return { shopId, channels: s.channels, autoEnabled: s.autoEnabled, beforeDueDays: s.beforeDueDays, overdueEveryDays: s.overdueEveryDays, language: s.language };
};

/** Settings + kaunse raste server par chalu (provider) */
export const getSettings = async (actor, { shopId }) => {
  if (!isManager(actor)) throw new AppError("You do not have permission to do this", 403, { code: "PERMISSION_DENIED" });
  const id = await resolveActorShop(actor, shopId);
  return { ...(await settingsFor(id)), availability: channelAvailability(), deliveryCallback: Boolean(twilioCallbackUrl()) };
};

export const updateSettings = async (actor, { shopId, ...changes }) => {
  if (!isManager(actor)) throw new AppError("You do not have permission to do this", 403, { code: "PERMISSION_DENIED" });
  const id = await resolveActorShop(actor, shopId);
  const current = await settingsFor(id);
  await ReminderSetting.upsert({ ...current, ...changes, shopId: id, updatedBy: actor.id });
  return getSettings(actor, { shopId: id });
};

// ---------- sandesh (notifications ke templates) ----------
const variantOf = (balance) => (balance.overdue > 0 ? "overdue" : balance.nextDueDate ? "due" : "outstanding");
const templateVars = ({ name, shop, balance, note }) => ({
  name,
  shopName: shop,
  amount: balance.outstanding,
  overdueAmount: balance.overdue,
  overdueSince: balance.overdueSince,
  dueDate: balance.nextDueDate,
  note: note || "",
});

/** Reminder ka sandesh { subject, message, active } (customer ki bhasha, warna shop ki). channel: whatsapp | sms | email */
export const buildReminder = async ({ lang, name, shop, balance, note, channel = "whatsapp" }) => {
  const r = await renderTemplate(`khata.reminder.${variantOf(balance)}`, channel.toUpperCase(), lang, templateVars({ name, shop, balance, note }));
  return { subject: r.title, message: r.body, active: r.active };
};

/** Customer (app user) ki pasand: khata ke kaunse raaste band */
const optedOutChannels = async (customerId) => {
  if (!customerId) return new Set();
  const prefs = await userChannels(customerId);
  return new Set(CHANNELS.filter((c) => !isAllowed(prefs, "khata", c.toUpperCase())));
};

/** App ke andar suchna (customer app user ho to). Ek reminder (sab raaste) = ek suchna */
const notifyInApp = async ({ view, customerId, shopId, shop, lang, dedupeKey }) => {
  if (!customerId) return;
  await sendNotification({
    event: "khata.reminder",
    variant: variantOf(view.balance),
    userId: customerId,
    shopId,
    data: { accountId: view.id, ...templateVars({ name: view.name, shop, balance: view.balance }), lang },
    link: "/dashboard/khata",
    channels: ["IN_APP"],
    dedupeKey: `khata:${dedupeKey}`,
  }).catch((err) => console.error("[reminders] in-app notify failed:", err.message));
};

/** Khate ke saath bhejne ki jaankari: mobile (khata / customer), email (customer), bhasha */
const recipientsFor = async (view) => {
  const account = await KhataAccount.findByPk(view.id, { attributes: ["id", "phone", "customerId"] });
  const user = account.customerId ? await User.findByPk(account.customerId, { attributes: ["id", "phone", "email", "language"] }) : null;
  const phone = account.phone || user?.phone || null;
  return { customerId: account.customerId, phone, email: user?.email || null, language: user?.language || null, whatsapp: phone, sms: phone };
};

/**
 * Ek reminder: pehle row (unique dedupeKey) -> dohraav par { duplicate } bina bheje;
 * phir provider; nateeja row par. Provider fail = row FAILED (error ke saath), exception nahi.
 */
const deliver = async ({ shopId, view, channel, reason, dedupeKey, message, subject, to, customerId, sentBy }) => {
  const provider = getChannelProvider(channel);
  let reminder;
  try {
    reminder = await Reminder.create({
      shopId,
      accountId: view.id,
      customerId,
      channel,
      reason,
      recipient: to,
      message,
      amount: view.balance.outstanding,
      overdueAmount: view.balance.overdue,
      dueDate: view.balance.overdueSince || view.balance.nextDueDate,
      status: "QUEUED",
      provider: provider?.name || null,
      dedupeKey,
      sentBy,
    });
  } catch (err) {
    if (err instanceof UniqueConstraintError) return { channel, duplicate: true, reminder: await Reminder.findOne({ where: { dedupeKey } }) };
    throw err;
  }
  try {
    if (!provider) throw new Error("Channel is not configured");
    const res = await provider.send({ channel, to, message, subject });
    await reminder.update({ status: res.status, providerMessageId: res.providerMessageId, sentAt: new Date() });
  } catch (err) {
    await reminder.update({ status: "FAILED", error: String(err.message || err).slice(0, 500) });
  }
  return { channel, duplicate: false, reminder };
};

const serialize = (r) => ({
  id: r.id,
  accountId: r.accountId,
  account: r.account ? { id: r.account.id, name: r.account.name, village: r.account.village } : null,
  shop: r.shop ? { id: r.shop.id, name: r.shop.name } : null,
  channel: r.channel,
  reason: r.reason,
  recipient: r.recipient,
  message: r.message,
  amount: money(r.amount),
  overdueAmount: money(r.overdueAmount),
  dueDate: r.dueDate,
  status: r.status,
  provider: r.provider,
  error: r.error,
  sentBy: r.sender ? { id: r.sender.id, name: r.sender.name } : null,
  sentAt: r.sentAt,
  deliveredAt: r.deliveredAt,
  createdAt: r.createdAt,
});
const include = [
  { model: KhataAccount, as: "account", attributes: ["id", "name", "village"] },
  { model: Shop, as: "shop", attributes: ["id", "name"] },
  { model: User, as: "sender", attributes: ["id", "name"] },
];

const loadManagedView = async (actor, accountId) => {
  if (!isManager(actor)) throw new AppError("You do not have permission to do this", 403, { code: "PERMISSION_DENIED" });
  const [view] = await loadAccountViews({ id: accountId, ...(isPlatform(actor) ? {} : { shopId: actor.shopId }) });
  if (!view) throw new AppError("Khata account not found", 404, { code: "KHATA_NOT_FOUND" });
  return view;
};

/** Bhejne se pehle dekhna: sandesh + kis raaste par kaun (dialog) */
export const previewReminder = async (actor, { accountId }) => {
  const view = await loadManagedView(actor, accountId);
  const settings = await settingsFor(view.shop.id);
  const shop = await Shop.findByPk(view.shop.id, { attributes: ["name"] });
  const to = await recipientsFor(view);
  const lang = to.language || settings.language;
  const availability = channelAvailability();
  const today = todayInIndia();
  const sent = new Set((await Reminder.findAll({ where: { dedupeKey: CHANNELS.map((c) => `manual:${view.id}:${c}:${today}`) }, attributes: ["channel"] })).map((r) => r.channel));
  const optedOut = await optedOutChannels(to.customerId);
  const channels = [];
  for (const c of CHANNELS) {
    const msg = await buildReminder({ lang, name: view.name, shop: shop.name, balance: view.balance, channel: c });
    channels.push({
      channel: c,
      enabled: settings.channels.includes(c), // shop ne chalu kiya
      available: Boolean(availability[c]) && msg.active, // server par provider + template chalu
      recipient: to[c] || null,
      sentToday: sent.has(c), // aaj haath se bheja ja chuka
      optedOut: optedOut.has(c), // customer ne ye raasta band kiya
    });
  }
  return {
    accountId: view.id,
    balance: view.balance,
    message: (await buildReminder({ lang, name: view.name, shop: shop.name, balance: view.balance })).message,
    channels,
  };
};

/** Shop: haath se reminder (chune raaste). Din mein ek raaste par ek -> dobara "duplicate" */
export const sendManual = async (actor, { accountId, channels, note }) => {
  const view = await loadManagedView(actor, accountId);
  if (view.balance.outstanding <= 0) throw new AppError("Nothing is due on this khata", 409, { code: "NOTHING_DUE" });
  const settings = await settingsFor(view.shop.id);
  const availability = channelAvailability();
  const to = await recipientsFor(view);
  const shop = await Shop.findByPk(view.shop.id, { attributes: ["name"] });
  const lang = to.language || settings.language;
  const optedOut = await optedOutChannels(to.customerId);
  const messages = {};
  for (const c of channels) {
    messages[c] = await buildReminder({ lang, name: view.name, shop: shop.name, balance: view.balance, note, channel: c });
    if (!settings.channels.includes(c) || !availability[c] || !messages[c].active) throw fieldError(400, "CHANNEL_UNAVAILABLE", "channels", { channel: c });
    if (!to[c]) throw fieldError(400, c === "email" ? "REMINDER_NO_EMAIL" : "REMINDER_NO_PHONE", "channels", { channel: c });
    if (optedOut.has(c)) throw fieldError(400, "REMINDER_OPTED_OUT", "channels", { channel: c });
  }
  const today = todayInIndia();

  const results = [];
  for (const channel of channels) {
    results.push(
      await deliver({
        shopId: view.shop.id,
        view,
        channel,
        reason: "manual",
        dedupeKey: `manual:${view.id}:${channel}:${today}`,
        message: messages[channel].message,
        subject: messages[channel].subject,
        to: to[channel],
        customerId: to.customerId,
        sentBy: actor.id,
      })
    );
  }
  if (results.every((r) => r.duplicate)) throw new AppError("A reminder was already sent today", 409, { code: "REMINDER_ALREADY_SENT" });
  await notifyInApp({ view, customerId: to.customerId, shopId: view.shop.id, shop: shop.name, lang, dedupeKey: `manual:${view.id}:${today}` });
  const ids = results.map((r) => r.reminder.id);
  const rows = await Reminder.findAll({ where: { id: ids }, include });
  const byId = new Map(rows.map((r) => [r.id, serialize(r)]));
  return { results: results.map((r) => ({ channel: r.channel, duplicate: r.duplicate, reminder: byId.get(r.reminder.id) })) };
};

/** India ka ghanta (auto reminder sirf din mein) */
const indiaHour = (now) => Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hour12: false, timeZone: "Asia/Kolkata" }).format(now));

/**
 * Apne aap reminder (scheduler, har ghante). Sirf jin shops ne autoEnabled kiya, din ke ghanton mein.
 *   overdue    -> har overdueEveryDays din ek baar (period ka number dedupeKey mein)
 *   due paas   -> due date se beforeDueDays din pehle, har due date par ek baar
 * Mobile / email na ho, ya raasta band -> chhod do (row nahi).
 */
export const runReminderSweep = async ({ now = new Date(), shopIds } = {}) => {
  const stats = { shops: 0, accounts: 0, sent: 0, failed: 0, duplicates: 0, skipped: 0 };
  const hour = indiaHour(now);
  if (hour < AUTO_HOURS.start || hour >= AUTO_HOURS.end) return { ...stats, outsideHours: true };
  const today = todayInIndia(now);
  const availability = channelAvailability();
  const settingsRows = await ReminderSetting.findAll({ where: { autoEnabled: true, ...(shopIds ? { shopId: shopIds } : {}) } });

  for (const s of settingsRows) {
    stats.shops += 1;
    const shop = await Shop.findByPk(s.shopId, { attributes: ["id", "name", "status"] });
    if (shop?.status !== "active" || !isFeatureEnabled("collections", s.shopId) || !isFeatureEnabled("khata", s.shopId)) continue;
    const channels = s.channels.filter((c) => availability[c]);
    const views = (await loadAccountViews({ shopId: s.shopId, status: "active" })).filter((v) => v.balance.outstanding > 0);
    for (const view of views) {
      const b = view.balance;
      let reason = null;
      let key = null;
      if (b.overdue > 0) {
        reason = "overdue";
        key = `overdue:${view.id}:${b.overdueSince}:${Math.floor(b.overdueDays / s.overdueEveryDays)}`;
      } else if (b.nextDueDate && b.nextDueDate <= addDays(today, s.beforeDueDays)) {
        reason = "before_due";
        key = `due:${view.id}:${b.nextDueDate}`;
      }
      if (!reason) continue;
      stats.accounts += 1;
      const to = await recipientsFor(view);
      const lang = to.language || s.language;
      const optedOut = await optedOutChannels(to.customerId);
      await notifyInApp({ view, customerId: to.customerId, shopId: s.shopId, shop: shop.name, lang, dedupeKey: key });
      for (const channel of channels) {
        const msg = await buildReminder({ lang, name: view.name, shop: shop.name, balance: b, channel });
        if (!to[channel] || optedOut.has(channel) || !msg.active) {
          stats.skipped += 1;
          continue;
        }
        const res = await deliver({ shopId: s.shopId, view, channel, reason, dedupeKey: `${key}:${channel}`, message: msg.message, subject: msg.subject, to: to[channel], customerId: to.customerId, sentBy: null });
        if (res.duplicate) stats.duplicates += 1;
        else if (res.reminder.status === "FAILED") stats.failed += 1;
        else stats.sent += 1;
      }
    }
  }
  return stats;
};

// ---------- itihaas ----------
export const listReminders = async (actor, { accountId, status, channel, reason, from, to, shopId, page = 1, limit = 20 }) => {
  const where = {};
  if (isPlatform(actor)) {
    if (shopId) where.shopId = shopId;
  } else if (actor.role.scope === "shop" && actor.permissions.includes("khata.view")) where.shopId = actor.shopId;
  else if (actor.role.scope === "self") where.customerId = actor.id;
  else throw new AppError("You do not have permission to do this", 403, { code: "PERMISSION_DENIED" });
  if (accountId) where.accountId = accountId;
  if (status) where.status = status;
  if (channel) where.channel = channel;
  if (reason) where.reason = reason;
  if (from || to) where.createdAt = { ...(from ? { [Op.gte]: new Date(`${from}T00:00:00+05:30`) } : {}), ...(to ? { [Op.lt]: new Date(`${addDays(to, 1)}T00:00:00+05:30`) } : {}) };
  const { rows, count } = await Reminder.findAndCountAll({ where, include, order: [["createdAt", "DESC"], ["id", "DESC"]], limit, offset: (page - 1) * limit });
  return { reminders: rows.map(serialize), pagination: { page, limit, total: count, pages: Math.max(1, Math.ceil(count / limit)) } };
};

// ---------- Twilio delivery callback ----------
const RANK = { QUEUED: 0, SENT: 1, DELIVERED: 2, FAILED: 2 };

/** Provider ki report -> reminder row (notifications ke webhook se bhi: listener). Haalat sirf aage badhti hai. */
export const applyReminderStatus = async ({ provider, messageId, status: next, errorCode }) => {
  const reminder = await Reminder.findOne({ where: { provider, providerMessageId: messageId } });
  if (!reminder || !next || RANK[next] === undefined) return false;
  if (RANK[next] < RANK[reminder.status] || reminder.status === next) return false;
  await reminder.update({
    status: next,
    ...(next === "DELIVERED" ? { deliveredAt: new Date() } : {}),
    ...(next === "SENT" && !reminder.sentAt ? { sentAt: new Date() } : {}),
    ...(next === "FAILED" ? { error: `Twilio ${errorCode || "failed"}` } : {}),
  });
  return true;
};

/** Purana callback raasta (pehle bheje sandesh): signature isi URL par; kaam notifications ka webhook karta hai */
export const COLLECTIONS_TWILIO_PATH = "/api/collections/reminders/webhook/twilio";
export const handleTwilioCallback = (params, signature) => notifyTwilioCallback(params, signature, COLLECTIONS_TWILIO_PATH);
