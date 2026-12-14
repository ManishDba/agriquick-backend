import { Op, UniqueConstraintError } from "sequelize";
import AppError from "../../../core/AppError.js";
import Notification from "../models/notification.model.js";

// Suchna bhejna (doosre modules) + apni suchnayein dekhna / padha karna (har user sirf apni).

/**
 * notify(userId, { type, title, body, link, data, dedupeKey }, { transaction })
 * dedupeKey pehle se ho -> kuch nahi (dobara suchna nahi). Transaction ke saath: kaam wapas to suchna bhi nahi.
 */
export const notify = async (userId, { type, title, body = null, link = null, data = {}, dedupeKey = null }, { transaction } = {}) => {
  if (!userId) return null;
  try {
    return await Notification.create({ userId, type, title, body, link, data, dedupeKey }, { transaction });
  } catch (err) {
    if (err instanceof UniqueConstraintError) return null;
    throw err;
  }
};

const serialize = (n) => ({ id: n.id, type: n.type, title: n.title, body: n.body, link: n.link, data: n.data, readAt: n.readAt, createdAt: n.createdAt });

export const listMine = async (actor, { unreadOnly, page = 1, limit = 20 }) => {
  const where = { userId: actor.id, ...(unreadOnly ? { readAt: null } : {}) };
  const [{ rows, count }, unread] = await Promise.all([
    Notification.findAndCountAll({ where, order: [["createdAt", "DESC"], ["id", "DESC"]], limit, offset: (page - 1) * limit }),
    Notification.count({ where: { userId: actor.id, readAt: null } }),
  ]);
  return { notifications: rows.map(serialize), unread, pagination: { page, limit, total: count, pages: Math.max(1, Math.ceil(count / limit)) } };
};

export const unreadCount = async (actor) => ({ unread: await Notification.count({ where: { userId: actor.id, readAt: null } }) });

export const markRead = async (actor, id) => {
  const n = await Notification.findOne({ where: { id, userId: actor.id } });
  if (!n) throw new AppError("Notification not found", 404, { code: "NOTIFICATION_NOT_FOUND" });
  if (!n.readAt) await n.update({ readAt: new Date() });
  return serialize(n);
};

export const markAllRead = async (actor) => {
  const [updated] = await Notification.update({ readAt: new Date() }, { where: { userId: actor.id, readAt: { [Op.is]: null } } });
  return { updated };
};
