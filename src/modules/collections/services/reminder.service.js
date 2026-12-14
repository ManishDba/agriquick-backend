import { Op, UniqueConstraintError } from "sequelize";
import AppError from "../../../core/AppError.js";
import { Reminder, ReminderSetting } from "../models/index.js";
import { KhataAccount } from "../../khata/models/index.js";
import { loadAccountViews } from "../../khata/index.js";
import { Shop, resolveActorShop } from "../../shops/index.js";
import { User, isPlatform } from "../../authentication/index.js";
import { todayInIndia } from "../../invoices/services/invoiceMath.js";
import { addDays } from "../../khata/services/khataMath.js";
import { getChannelProvider, channelAvailability } from "./channels/index.js";
import { verifyTwilioSignature, twilioCallbackUrl } from "./channels/twilio.channel.js";
import { CHANNELS, DEFAULT_SETTINGS, AUTO_HOURS } from "../config/collections.options.js";

// Due reminders (WhatsApp / SMS / Email). Paisa / ledger nahi chhuta: sirf sandesh + itihaas.
// Dohraav nahi: har reminder ki unique dedupeKey; bhejne se PEHLE row (QUEUED) -> ek saath do baar bhi ek hi.
// Network (provider) call row banne ke BAAD, transaction ke bahar; nateeja row par (SENT / FAILED / QUEUED).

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

// ---------- sandesh ----------
const rupees = (v, lang) => new Intl.NumberFormat(lang === "hi" ? "hi-IN" : "en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(v);
const dateText = (iso, lang) => new Intl.DateTimeFormat(lang === "hi" ? "hi-IN" : "en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

/** Reminder ka sandesh (customer ki bhasha, warna shop ki) */
export const buildMessage = ({ lang, name, shop, balance, note }) => {
  const amount = rupees(balance.outstanding, lang);
  const overdue = balance.overdue > 0;
  const lines =
    lang === "hi"
      ? [
          `नमस्ते ${name},`,
          overdue
            ? `${shop} में आपके खाते में ${amount} बाकी है, जिसमें ${rupees(balance.overdue, lang)} ${dateText(balance.overdueSince, lang)} से बाकी है।`
            : `${shop} में आपके खाते में ${amount} बाकी है${balance.nextDueDate ? `, चुकाने की तारीख ${dateText(balance.nextDueDate, lang)}` : ""}।`,
          "कृपया दुकान पर या UPI से चुकाएँ। धन्यवाद।",
        ]
      : [
          `Namaste ${name},`,
          overdue
            ? `Your khata at ${shop} has ${amount} due, of which ${rupees(balance.overdue, lang)} is overdue since ${dateText(balance.overdueSince, lang)}.`
            : `Your khata at ${shop} has ${amount} due${balance.nextDueDate ? ` by ${dateText(balance.nextDueDate, lang)}` : ""}.`,
          "Please pay at the shop or by UPI. Thank you.",
        ];
  if (note) lines.push(note);
  lines.push(`- ${shop}`);
  return lines.join("\n");
};

const subjectFor = (lang, shop) => (lang === "hi" ? `${shop}: खाते का बाकी` : `${shop}: payment reminder`);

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
  return {
    accountId: view.id,
    balance: view.balance,
    message: buildMessage({ lang, name: view.name, shop: shop.name, balance: view.balance }),
    channels: CHANNELS.map((c) => ({
      channel: c,
      enabled: settings.channels.includes(c), // shop ne chalu kiya
      available: Boolean(availability[c]), // server par provider
      recipient: to[c] || null,
      sentToday: sent.has(c), // aaj haath se bheja ja chuka
    })),
  };
};

/** Shop: haath se reminder (chune raaste). Din mein ek raaste par ek -> dobara "duplicate" */
export const sendManual = async (actor, { accountId, channels, note }) => {
  const view = await loadManagedView(actor, accountId);
  if (view.balance.outstanding <= 0) throw new AppError("Nothing is due on this khata", 409, { code: "NOTHING_DUE" });
  const settings = await settingsFor(view.shop.id);
  const availability = channelAvailability();
  const to = await recipientsFor(view);
  for (const c of channels) {
    if (!settings.channels.includes(c) || !availability[c]) throw fieldError(400, "CHANNEL_UNAVAILABLE", "channels", { channel: c });
    if (!to[c]) throw fieldError(400, c === "email" ? "REMINDER_NO_EMAIL" : "REMINDER_NO_PHONE", "channels", { channel: c });
  }
  const shop = await Shop.findByPk(view.shop.id, { attributes: ["name"] });
  const lang = to.language || settings.language;
  const message = buildMessage({ lang, name: view.name, shop: shop.name, balance: view.balance, note });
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
        message,
        subject: subjectFor(lang, shop.name),
        to: to[channel],
        customerId: to.customerId,
        sentBy: actor.id,
      })
    );
  }
  if (results.every((r) => r.duplicate)) throw new AppError("A reminder was already sent today", 409, { code: "REMINDER_ALREADY_SENT" });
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
    if (shop?.status !== "active") continue;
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
      const message = buildMessage({ lang, name: view.name, shop: shop.name, balance: b });
      for (const channel of channels) {
        if (!to[channel]) {
          stats.skipped += 1;
          continue;
        }
        const res = await deliver({ shopId: s.shopId, view, channel, reason, dedupeKey: `${key}:${channel}`, message, subject: subjectFor(lang, shop.name), to: to[channel], customerId: to.customerId, sentBy: null });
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
const TWILIO_STATUS = { queued: "QUEUED", accepted: "QUEUED", sending: "QUEUED", sent: "SENT", delivered: "DELIVERED", read: "DELIVERED", failed: "FAILED", undelivered: "FAILED" };

/** Signature (Twilio auth token se) ke bina kuch nahi badalta; haalat sirf aage badhti hai (DELIVERED -> SENT nahi) */
export const handleTwilioCallback = async (params, signature) => {
  const url = twilioCallbackUrl();
  if (!url || !verifyTwilioSignature(url, params, signature)) throw new AppError("Invalid signature", 400, { code: "WEBHOOK_SIGNATURE_INVALID" });
  const reminder = await Reminder.findOne({ where: { provider: "twilio", providerMessageId: params.MessageSid } });
  const next = TWILIO_STATUS[params.MessageStatus];
  if (!reminder || !next) return { received: true, updated: false };
  if (RANK[next] < RANK[reminder.status] || reminder.status === next) return { received: true, updated: false };
  await reminder.update({
    status: next,
    ...(next === "DELIVERED" ? { deliveredAt: new Date() } : {}),
    ...(next === "SENT" && !reminder.sentAt ? { sentAt: new Date() } : {}),
    ...(next === "FAILED" ? { error: `Twilio ${params.ErrorCode || params.MessageStatus}` } : {}),
  });
  return { received: true, updated: true };
};
