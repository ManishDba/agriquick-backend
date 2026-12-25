import { Op } from "sequelize";
import AppError from "../../../core/AppError.js";
import { isPlatform } from "../../authentication/index.js";
import { NotificationDelivery } from "../models/index.js";
import { getChannelProvider } from "../providers/index.js";
import { verifyTwilioSignature, publicUrl, TWILIO_CALLBACK_PATH } from "../providers/twilio.provider.js";
import { DELIVERY_STATUSES, EXTERNAL_CHANNELS, retryDelayMs, STUCK_SENDING_MS } from "../config/notification.options.js";
import { renderTemplate, pickLocale } from "./template.service.js";
import { EVENTS } from "../config/notification.templates.js";

// Outbox (notification_deliveries) ko provider tak pahunchana:
//   claim (QUEUED -> SENDING, ek hi baar: do server / do sweep ek row nahi bhejte) -> provider -> SENT
//   fail -> QUEUED + nextAttemptAt (1, 5, 30, 120 min), maxAttempts ke baad / pakki galti par FAILED
// Retry sweep (index.js start) har minute; admin FAILED ko haath se dobara bhej sakta hai.

// APP_URL: email ke link ka pata, jab CLIENT_URL se alag ho (local app + live database)
const appUrl = () => process.env.APP_URL || process.env.CLIENT_URL;
const absoluteLink = (link) => (link && appUrl() ? `${appUrl().replace(/\/$/, "")}${link}` : null);
const errorText = (err) => String(err?.message || err).slice(0, 500);

/** Ek row bhejo (agar abhi bhejne layak). Lautata hai nayi haalat ya null (kisi aur ne le li / abhi nahi) */
export const dispatchDelivery = async (id, { now = new Date() } = {}) => {
  const [count, rows] = await NotificationDelivery.update(
    { status: "SENDING", attempts: NotificationDelivery.sequelize.literal("attempts + 1") },
    { where: { id, status: "QUEUED", sensitive: false, nextAttemptAt: { [Op.lte]: now } }, returning: true }
  );
  if (!count) return null;
  const row = rows[0];
  const provider = getChannelProvider(row.channel);
  try {
    if (!provider) throw Object.assign(new Error("Channel is not configured"), { permanent: false });
    const res = await provider.send({ channel: row.channel.toLowerCase(), to: row.recipient, message: row.body, subject: row.subject, link: absoluteLink(row.link) });
    await row.update({ status: "SENT", provider: provider.name, providerMessageId: res?.providerMessageId || null, sentAt: new Date(), nextAttemptAt: null, lastError: null });
  } catch (err) {
    const final = err?.permanent || row.attempts >= row.maxAttempts;
    await row.update({
      status: final ? "FAILED" : "QUEUED",
      provider: provider?.name || row.provider,
      lastError: errorText(err),
      nextAttemptAt: final ? null : new Date(Date.now() + retryDelayMs(row.attempts)),
    });
  }
  return row.status;
};

const dispatchMany = async (ids) => {
  for (const id of ids) {
    try {
      await dispatchDelivery(id);
    } catch (err) {
      console.error(`[notify] delivery ${id} failed:`, err.message);
    }
  }
};

/** Transaction pakki hone ke baad (ya abhi, bina transaction) - jawab rukta nahi */
export const scheduleDispatch = (ids, transaction) => {
  if (!ids.length) return;
  const kick = () => setImmediate(() => dispatchMany(ids));
  if (transaction) transaction.afterCommit(kick);
  else kick();
};

/** Retry sweep: atki SENDING rows wapas, phir jinka samay aa gaya unhe bhejo */
export const runRetrySweep = async ({ now = new Date(), limit = 100 } = {}) => {
  const [stuck] = await NotificationDelivery.update(
    { status: "QUEUED", nextAttemptAt: now, lastError: "Interrupted while sending" },
    { where: { status: "SENDING", sensitive: false, updatedAt: { [Op.lt]: new Date(now.getTime() - STUCK_SENDING_MS) } } }
  );
  const due = await NotificationDelivery.findAll({ where: { status: "QUEUED", sensitive: false, nextAttemptAt: { [Op.lte]: now } }, attributes: ["id"], order: [["nextAttemptAt", "ASC"]], limit });
  const stats = { stuck, picked: due.length, sent: 0, failed: 0, retrying: 0 };
  for (const { id } of due) {
    const status = await dispatchDelivery(id, { now });
    if (status === "SENT") stats.sent += 1;
    else if (status === "FAILED") stats.failed += 1;
    else if (status === "QUEUED") stats.retrying += 1;
  }
  return stats;
};

// ---------- OTP (sensitive): turant, bina itihaas ke text ke ----------
const mask = (to) => {
  const s = String(to);
  if (s.includes("@")) {
    const [name, domain] = s.split("@");
    return `${name.slice(0, 2)}***@${domain}`;
  }
  return `${"*".repeat(Math.max(0, s.length - 4))}${s.slice(-4)}`;
};

/**
 * OTP bhejo (abhi, isi request mein): login (auth.otp) ya delivery (delivery.otp, vars: orderNumber).
 * Itihaas mein sirf "bheja / fail" - OTP, sandesh, poora pata nahi.
 * Fail -> throw (bulane wala apna fallback khud karta hai). Retry nahi (naya OTP user maangta hai).
 */
export const sendOtpMessage = async ({ channel = "EMAIL", to, code, minutes, language, userId = null, shopId = null, provider: chosen, event = "auth.otp", vars = {} }) => {
  if (!EXTERNAL_CHANNELS.includes(channel)) throw new Error(`OTP channel not supported: ${channel}`);
  const locale = pickLocale(language);
  const msg = await renderTemplate(event, channel, locale, { ...vars, code, minutes });
  // provider: OTP settings (Super Admin, shop / global) ka chuna hua; na diya ho to .env wala (purana tareeka)
  const provider = chosen === undefined ? getChannelProvider(channel, { purpose: "otp" }) : chosen;
  const row = await NotificationDelivery.create({
    userId,
    shopId,
    event,
    category: EVENTS[event]?.category || "security",
    channel,
    locale,
    recipient: mask(to),
    subject: msg.title.split(String(code)).join("******"),
    body: null,
    sensitive: true,
    status: "SENDING",
    provider: provider?.name || null,
    attempts: 1,
    maxAttempts: 1,
  });
  try {
    if (!provider) throw new Error("OTP channel is not configured");
    const res = await provider.send({ channel: channel.toLowerCase(), to, subject: msg.title, message: msg.body, highlight: channel === "EMAIL" ? code : undefined });
    await row.update({ status: "SENT", providerMessageId: res?.providerMessageId || null, sentAt: new Date() });
  } catch (err) {
    await row.update({ status: "FAILED", lastError: errorText(err) });
    throw err;
  }
};

// ---------- admin: outbox dekhna + dobara bhejna ----------
const canManage = (actor) => isPlatform(actor) || (actor.role.scope === "shop" && actor.permissions.includes("notification.manage"));
const assertManager = (actor) => {
  if (!canManage(actor)) throw new AppError("You do not have permission to do this", 403, { code: "PERMISSION_DENIED" });
};
const scopeWhere = (actor, shopId) => (isPlatform(actor) ? (shopId ? { shopId } : {}) : { shopId: actor.shopId });

const serializeDelivery = (d) => ({
  id: d.id,
  notificationId: d.notificationId,
  user: d.user ? { id: d.user.id, name: d.user.name } : null,
  shopId: d.shopId,
  event: d.event,
  category: d.category,
  channel: d.channel,
  recipient: d.recipient,
  subject: d.subject,
  body: d.sensitive ? null : d.body,
  sensitive: d.sensitive,
  status: d.status,
  provider: d.provider,
  attempts: d.attempts,
  maxAttempts: d.maxAttempts,
  nextAttemptAt: d.nextAttemptAt,
  lastError: d.lastError,
  sentAt: d.sentAt,
  deliveredAt: d.deliveredAt,
  createdAt: d.createdAt,
  retryable: d.status === "FAILED" && !d.sensitive,
});

export const listDeliveries = async (actor, { status, channel, category, event, shopId, page = 1, limit = 20 }) => {
  assertManager(actor);
  const where = { ...scopeWhere(actor, shopId) };
  if (status) where.status = status;
  if (channel) where.channel = channel;
  if (category) where.category = category;
  if (event) where.event = { [Op.like]: `${event}%` };
  const [{ rows, count }, grouped] = await Promise.all([
    NotificationDelivery.findAndCountAll({ where, include: [{ association: "user", attributes: ["id", "name"] }], order: [["createdAt", "DESC"], ["id", "DESC"]], limit, offset: (page - 1) * limit }),
    NotificationDelivery.count({ where: scopeWhere(actor, shopId), group: ["status"] }),
  ]);
  const summary = Object.fromEntries(DELIVERY_STATUSES.map((s) => [s, 0]));
  for (const g of grouped) summary[g.status] = Number(g.count);
  return { deliveries: rows.map(serializeDelivery), summary, pagination: { page, limit, total: count, pages: Math.max(1, Math.ceil(count / limit)) } };
};

/** FAILED -> ek aur koshish abhi (jawab mein nateeja) */
export const retryDelivery = async (actor, id) => {
  assertManager(actor);
  const row = await NotificationDelivery.findOne({ where: { id, ...scopeWhere(actor) } });
  if (!row) throw new AppError("Delivery not found", 404, { code: "DELIVERY_LOG_NOT_FOUND" });
  if (row.sensitive || row.status !== "FAILED") throw new AppError("Only failed messages can be sent again", 409, { code: "NOTIFICATION_NOT_RETRYABLE", params: { status: row.status } });
  const [updated] = await NotificationDelivery.update(
    { status: "QUEUED", nextAttemptAt: new Date(), maxAttempts: row.attempts + 1 },
    { where: { id: row.id, status: "FAILED" } } // ek saath do click: ek hi
  );
  if (!updated) throw new AppError("Only failed messages can be sent again", 409, { code: "NOTIFICATION_NOT_RETRYABLE", params: { status: "QUEUED" } });
  await dispatchDelivery(row.id);
  const fresh = await NotificationDelivery.findByPk(row.id, { include: [{ association: "user", attributes: ["id", "name"] }] });
  return serializeDelivery(fresh);
};

// ---------- provider ki delivery report (Twilio callback) ----------
const RANK = { QUEUED: 0, SENDING: 0, SENT: 1, DELIVERED: 2, FAILED: 2 };
export const TWILIO_STATUS = { queued: "QUEUED", accepted: "QUEUED", sending: "QUEUED", sent: "SENT", delivered: "DELIVERED", read: "DELIVERED", failed: "FAILED", undelivered: "FAILED" };

// Doosre modules ke apne outbox (jaise collections ke reminders): onProviderStatus(async ({ provider, messageId, status, errorCode }) => updated?)
const listeners = [];
export const onProviderStatus = (listener) => {
  listeners.push(listener);
};

/** Signature (Twilio auth token se) ke bina kuch nahi; haalat sirf aage badhti hai (DELIVERED -> SENT nahi) */
export const handleTwilioCallback = async (params, signature, path = TWILIO_CALLBACK_PATH) => {
  const url = publicUrl(path);
  if (!url || !verifyTwilioSignature(url, params, signature)) throw new AppError("Invalid signature", 400, { code: "WEBHOOK_SIGNATURE_INVALID" });
  const next = TWILIO_STATUS[params.MessageStatus];
  if (!next || !params.MessageSid) return { received: true, updated: false };
  let updated = false;
  const row = await NotificationDelivery.findOne({ where: { provider: "twilio", providerMessageId: params.MessageSid } });
  if (row && RANK[next] > RANK[row.status]) {
    await row.update({
      status: next,
      ...(next === "DELIVERED" ? { deliveredAt: new Date() } : {}),
      ...(next === "FAILED" ? { lastError: `Twilio ${params.ErrorCode || params.MessageStatus}` } : {}),
    });
    updated = true;
  }
  for (const listener of listeners) {
    if (await listener({ provider: "twilio", messageId: params.MessageSid, status: next, errorCode: params.ErrorCode || null })) updated = true;
  }
  return { received: true, updated };
};
