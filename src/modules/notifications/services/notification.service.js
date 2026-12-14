import { Op, UniqueConstraintError } from "sequelize";
import sequelize from "../../../config/db.js";
import AppError from "../../../core/AppError.js";
import { User, Role, Permission } from "../../authentication/models/index.js";
import { Notification, NotificationDelivery } from "../models/index.js";
import { EVENTS } from "../config/notification.templates.js";
import { CATEGORIES, CHANNELS, EXTERNAL_CHANNELS, LOCALES, enabledChannels, maxAttempts } from "../config/notification.options.js";
import { renderTemplate, templateKeyFor, pickLocale } from "./template.service.js";
import { userChannels, isAllowed } from "./preference.service.js";
import { getChannelProvider } from "../providers/index.js";
import { scheduleDispatch } from "./dispatch.service.js";

// Ek hi raasta har suchna ke liye (orders, payments, khata, delivery...):
//   sendNotification({ event, variant?, userId, shopId?, data, link?, dedupeKey?, to?: { email, phone }, channels? }, { transaction })
// 1) template (admin ka badla ya code ka) user ki bhasha mein   2) user ki pasand + platform ke raaste
// 3) itihaas (notifications) + bahar ke raaston ki outbox rows (QUEUED) - sab ISI transaction mein
// 4) transaction pakki hone ke BAAD provider (rollback = kuch nahi gaya). Fail -> retry (dispatch.service).
// Dohraav nahi: dedupeKey unique (suchna) + `${dedupeKey}:${raasta}` (outbox).

const clip = (s, n) => (s && s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Unique key takraav par transaction toote nahi: savepoint ke andar banao, takraav = null */
const createOnce = async (Model, values, transaction) => {
  try {
    if (!transaction) return await Model.create(values);
    return await sequelize.transaction({ transaction }, (t) => Model.create(values, { transaction: t }));
  } catch (err) {
    if (err instanceof UniqueConstraintError) return null;
    throw err;
  }
};

/** Dono bhashaon mein IN_APP text: { en: { title, body }, hi: {...} } */
const inAppContent = async (key, data) => {
  const content = {};
  for (const locale of LOCALES) {
    const r = await renderTemplate(key, "IN_APP", locale, data);
    content[locale] = { title: r.title, body: r.body || null };
  }
  return content;
};

export const sendNotification = async ({ event, variant = null, userId, shopId = null, data = {}, link = null, dedupeKey = null, to = {}, channels = null, fallback = null }, { transaction } = {}) => {
  if (!userId) return null;
  const key = templateKeyFor(event, variant);
  const def = EVENTS[event];
  if (!key && !fallback) throw new Error(`Unknown notification event: ${event}`);
  const category = def?.category || null;
  const mandatory = Boolean(category && CATEGORIES[category]?.mandatory);

  const user = await User.findByPk(userId, { attributes: ["id", "email", "phone", "language", "status"], transaction });
  if (!user) return null;
  const locale = pickLocale(user.language);
  const prefs = await userChannels(userId, transaction);
  const platformOn = enabledChannels();
  const wanted = (channels || CHANNELS).filter((ch) => platformOn.includes(ch) && (mandatory || isAllowed(prefs, category, ch)));

  // Kaunse raaste: template us raaste par chalu ho (admin / default)
  const rendered = {};
  for (const ch of wanted) {
    if (!key) {
      if (ch === "IN_APP") rendered[ch] = { title: fallback.title, body: fallback.body || null };
      continue;
    }
    const r = await renderTemplate(key, ch, locale, data);
    if (r?.active) rendered[ch] = r;
  }
  const inApp = Boolean(rendered.IN_APP);
  const content = key ? await inAppContent(key, data) : null;
  const own = rendered.IN_APP || (key ? await renderTemplate(key, "IN_APP", locale, data) : fallback);

  const notification = await createOnce(
    Notification,
    {
      userId,
      type: event,
      category,
      inApp,
      title: clip(own.title, 200),
      body: clip(own.body || null, 500),
      link,
      data: variant && !data.status ? { ...data, status: variant } : data,
      content,
      dedupeKey,
    },
    transaction
  );
  if (!notification) return null; // pehle bhej chuke

  // Bahar ke raaste: provider chalu + pata (email / mobile) ho tabhi row
  const ids = [];
  if (user.status === "active") {
    for (const ch of EXTERNAL_CHANNELS) {
      if (!rendered[ch] || !getChannelProvider(ch)) continue;
      const recipient = ch === "EMAIL" ? to.email || user.email : to.phone || user.phone;
      if (!recipient) continue;
      const row = await createOnce(
        NotificationDelivery,
        {
          notificationId: notification.id,
          userId,
          shopId,
          event,
          category,
          channel: ch,
          locale,
          recipient,
          subject: clip(rendered[ch].title, 200),
          body: rendered[ch].body,
          link,
          status: "QUEUED",
          maxAttempts: maxAttempts(),
          nextAttemptAt: new Date(),
          dedupeKey: dedupeKey ? `${dedupeKey}:${ch}` : null,
        },
        transaction
      );
      if (row) ids.push(row.id);
    }
  }
  scheduleDispatch(ids, transaction);
  return notification;
};

/**
 * Purana tareeka (delivery jaise modules): notify(userId, { type, title, body, link, data, dedupeKey, shopId, to }, { transaction })
 * type = event; data.status = variant (jaise delivery.status + ARRIVING). title / body sirf anjaane type ke liye.
 */
export const notify = (userId, { type, title, body = null, link = null, data = {}, dedupeKey = null, shopId = null, to } = {}, { transaction } = {}) =>
  sendNotification({ event: type, variant: data?.status || null, userId, shopId, data, link, dedupeKey, to, fallback: { title, body } }, { transaction });

/** Shop ke woh active log jinke paas permission ho (jaise order.manage: naya order) */
export const usersWithPermission = (shopId, permission, transaction) =>
  User.findAll({
    where: { shopId, status: "active" },
    attributes: ["id"],
    include: [{ model: Role, as: "role", attributes: [], required: true, include: [{ model: Permission, as: "permissions", attributes: [], where: { key: permission }, through: { attributes: [] } }] }],
    transaction,
  });

/** Shop ke sab jimmedar logon ko (dedupeKey har user ki alag) */
export const notifyShopUsers = async (shopId, permission, payload, { transaction } = {}) => {
  for (const u of await usersWithPermission(shopId, permission, transaction)) {
    await notify(u.id, { ...payload, shopId, dedupeKey: payload.dedupeKey ? `${payload.dedupeKey}:${u.id}` : null }, { transaction });
  }
};

// ---------- apni suchnayein (har user sirf apni, sirf app wali) ----------
const serialize = (n) => ({
  id: n.id,
  type: n.type,
  category: n.category,
  title: n.title,
  body: n.body,
  content: n.content,
  link: n.link,
  data: n.data,
  readAt: n.readAt,
  createdAt: n.createdAt,
});

const mine = (actor) => ({ userId: actor.id, inApp: true });

export const listMine = async (actor, { status, category, page = 1, limit = 20 }) => {
  const where = { ...mine(actor) };
  if (status === "unread") where.readAt = { [Op.is]: null };
  if (status === "read") where.readAt = { [Op.ne]: null };
  if (category) where.category = category;
  const [{ rows, count }, unread] = await Promise.all([
    Notification.findAndCountAll({ where, order: [["createdAt", "DESC"], ["id", "DESC"]], limit, offset: (page - 1) * limit }),
    Notification.count({ where: { ...mine(actor), readAt: { [Op.is]: null } } }),
  ]);
  return { notifications: rows.map(serialize), unread, pagination: { page, limit, total: count, pages: Math.max(1, Math.ceil(count / limit)) } };
};

export const unreadCount = async (actor) => ({ unread: await Notification.count({ where: { ...mine(actor), readAt: { [Op.is]: null } } }) });

const findMine = async (actor, id) => {
  const n = await Notification.findOne({ where: { id, ...mine(actor) } });
  if (!n) throw new AppError("Notification not found", 404, { code: "NOTIFICATION_NOT_FOUND" });
  return n;
};

export const markRead = async (actor, id) => {
  const n = await findMine(actor, id);
  if (!n.readAt) await n.update({ readAt: new Date() });
  return serialize(n);
};

export const markUnread = async (actor, id) => {
  const n = await findMine(actor, id);
  if (n.readAt) await n.update({ readAt: null });
  return serialize(n);
};

export const markAllRead = async (actor, { category } = {}) => {
  const [updated] = await Notification.update({ readAt: new Date() }, { where: { ...mine(actor), readAt: { [Op.is]: null }, ...(category ? { category } : {}) } });
  return { updated };
};
