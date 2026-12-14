import { Op } from "sequelize";
import sequelize from "../../../config/db.js";
import AppError from "../../../core/AppError.js";
import { isPlatform } from "../../authentication/index.js";
import { User } from "../../authentication/models/index.js";
import { Shop } from "../../shops/index.js";
import { Order } from "../../orders/index.js";
import { notify, notifyShopUsers } from "../../notifications/index.js";
import { Complaint, ComplaintMessage } from "../models/index.js";
import { OPEN_STATUSES } from "../config/complaint.options.js";

// Shikayat: customer kholta hai (apne order par ya aam), shop admin (complaint.manage) apni shop ki dekhta / jawab /
// haalat badalta hai, super admin sab. Customer ko staff ka "internal" note kabhi nahi dikhta.
// Suchna: nayi shikayat -> shop; staff ka jawab / haalat -> customer.

const notFound = () => new AppError("Complaint not found", 404, { code: "COMPLAINT_NOT_FOUND" });
const denied = () => new AppError("You do not have permission to do this", 403, { code: "PERMISSION_DENIED" });
const isStaff = (actor) => isPlatform(actor) || (actor.role.scope === "shop" && actor.permissions.includes("complaint.manage"));
const isCustomer = (actor) => actor.role.scope === "self";

const scopeWhere = (actor, shopId) => {
  if (isPlatform(actor)) return shopId ? { shopId } : {};
  if (isStaff(actor)) return { shopId: actor.shopId };
  if (isCustomer(actor)) return { customerId: actor.id };
  throw denied();
};

const serialize = (c, actor, { withMessages = false } = {}) => ({
  id: c.id,
  number: c.number,
  shop: c.shop ? { id: c.shop.id, name: c.shop.name } : { id: c.shopId },
  customer: c.customer && !isCustomer(actor) ? { id: c.customer.id, name: c.customer.name, phone: c.customer.phone } : undefined,
  order: c.order ? { id: c.order.id, orderNumber: c.order.orderNumber } : null,
  category: c.category,
  subject: c.subject,
  description: c.description,
  status: c.status,
  priority: c.priority,
  resolvedAt: c.resolvedAt,
  closedAt: c.closedAt,
  lastActivityAt: c.lastActivityAt,
  createdAt: c.createdAt,
  messages: withMessages
    ? (c.messages || [])
        .filter((m) => !m.internal || !isCustomer(actor))
        .sort((a, b) => a.createdAt - b.createdAt || a.id - b.id)
        .map((m) => ({ id: m.id, message: m.message, internal: m.internal, author: m.author ? { id: m.author.id, name: m.author.name } : null, fromCustomer: m.authorRole === "CUSTOMER", createdAt: m.createdAt }))
    : undefined,
});

const include = [
  { model: Shop, as: "shop", attributes: ["id", "name"] },
  { model: User, as: "customer", attributes: ["id", "name", "phone"] },
  { model: Order, as: "order", attributes: ["id", "orderNumber"] },
];

const load = async (actor, id, transaction) => {
  const c = await Complaint.findOne({ where: { id, ...scopeWhere(actor) }, include: [...include, { model: ComplaintMessage, as: "messages", include: [{ model: User, as: "author", attributes: ["id", "name"] }] }], transaction });
  if (!c) throw notFound();
  return c;
};

export const listComplaints = async (actor, { status, category, priority, search, shopId, open, page = 1, limit = 20 }) => {
  const where = scopeWhere(actor, shopId);
  if (status) where.status = status;
  else if (open) where.status = OPEN_STATUSES;
  if (category) where.category = category;
  if (priority) where.priority = priority;
  if (search) {
    const like = { [Op.iLike]: `%${search.replace(/[%_\\]/g, "\\$&")}%` };
    where[Op.or] = [{ subject: like }, { number: like }, { "$customer.name$": like }];
  }
  const base = scopeWhere(actor, shopId);
  const [{ rows, count }, grouped] = await Promise.all([
    Complaint.findAndCountAll({ where, include, order: [["lastActivityAt", "DESC"], ["id", "DESC"]], limit, offset: (page - 1) * limit, subQuery: false }),
    Complaint.count({ where: base, group: ["status"] }),
  ]);
  const counts = Object.fromEntries(["OPEN", "IN_PROGRESS", "RESOLVED", "CLOSED"].map((s) => [s, 0]));
  for (const g of grouped) counts[g.status] = Number(g.count);
  return { complaints: rows.map((c) => serialize(c, actor)), counts, pagination: { page, limit, total: count, pages: Math.max(1, Math.ceil(count / limit)) } };
};

export const getComplaint = async (actor, id) => serialize(await load(actor, id), actor, { withMessages: true });

/** Customer: nayi shikayat. Order diya ho to apna hona chahiye (shop wahi). Warna di gayi / apni shop. */
export const createComplaint = async (actor, { shopId, orderId, category, subject, description }) => {
  if (!isCustomer(actor)) throw denied();
  let shop = shopId || actor.shopId || null;
  if (orderId) {
    const order = await Order.findOne({ where: { id: orderId, customerId: actor.id }, attributes: ["id", "shopId", "orderNumber"] });
    if (!order) {
      const e = new AppError("Order not found", 404, { code: "ORDER_NOT_FOUND" });
      e.details = { orderId: "ORDER_NOT_FOUND" };
      throw e;
    }
    shop = order.shopId;
  }
  if (!shop || !(await Shop.findOne({ where: { id: shop }, attributes: ["id"] }))) {
    const e = new AppError("Please choose a shop", 400, { code: "SHOP_REQUIRED" });
    e.details = { shopId: "SHOP_REQUIRED" };
    throw e;
  }
  const id = await sequelize.transaction(async (transaction) => {
    const c = await Complaint.create({ shopId: shop, customerId: actor.id, orderId: orderId || null, category, subject, description, lastActivityAt: new Date() }, { transaction });
    await c.update({ number: `CMP-${String(c.id).padStart(5, "0")}` }, { transaction });
    await notifyShopUsers(shop, "complaint.manage", { type: "complaint.new", link: `/dashboard/complaints/details?id=${c.id}`, data: { complaintId: c.id, number: c.number, subject, customerName: actor.name || "" }, dedupeKey: `complaint:${c.id}:new` }, { transaction });
    return c.id;
  });
  return getComplaint(actor, id);
};

/** Jawab: customer (apni, band nahi; hal hui ho to phir khulti) / staff (internal note bhi) */
export const addMessage = async (actor, id, { message, internal }) => {
  await sequelize.transaction(async (transaction) => {
    const c = await load(actor, id, transaction);
    const staff = isStaff(actor);
    if (c.status === "CLOSED") throw new AppError("This complaint is closed", 409, { code: "COMPLAINT_CLOSED" });
    await ComplaintMessage.create({ complaintId: c.id, authorId: actor.id, authorRole: actor.role.key, message, internal: staff ? Boolean(internal) : false }, { transaction });
    const changes = { lastActivityAt: new Date() };
    if (!staff && c.status === "RESOLVED") changes.status = "OPEN"; // customer santusht nahi
    if (staff && !internal && c.status === "OPEN") changes.status = "IN_PROGRESS";
    await c.update(changes, { transaction });
    if (staff && !internal) {
      await notify(c.customerId, { type: "complaint.reply", shopId: c.shopId, link: `/dashboard/complaints/details?id=${c.id}`, data: { complaintId: c.id, number: c.number, subject: c.subject }, dedupeKey: `complaint:${c.id}:reply:${Date.now()}` }, { transaction });
    }
  });
  return getComplaint(actor, id);
};

/** Haalat / priority: staff sab; customer sirf apni band (CLOSED) kar sakta */
export const updateComplaint = async (actor, id, { status, priority }) => {
  const staff = isStaff(actor);
  if (!staff && (priority || (status && status !== "CLOSED"))) throw denied();
  await sequelize.transaction(async (transaction) => {
    const c = await load(actor, id, transaction);
    const changes = { lastActivityAt: new Date() };
    if (priority) changes.priority = priority;
    if (status && status !== c.status) {
      changes.status = status;
      if (status === "RESOLVED") changes.resolvedAt = new Date();
      if (status === "CLOSED") changes.closedAt = new Date();
      if (OPEN_STATUSES.includes(status)) Object.assign(changes, { resolvedAt: null, closedAt: null });
      if (staff) await notify(c.customerId, { type: "complaint.status", variant: undefined, shopId: c.shopId, link: `/dashboard/complaints/details?id=${c.id}`, data: { complaintId: c.id, number: c.number, subject: c.subject, status }, dedupeKey: `complaint:${c.id}:status:${status}:${Date.now()}` }, { transaction });
    }
    await c.update(changes, { transaction });
  });
  return getComplaint(actor, id);
};

/** Panel: khuli shikayatein (platform) */
export const complaintCounts = async () => {
  const rows = await Complaint.count({ group: ["status"] });
  const out = Object.fromEntries(["OPEN", "IN_PROGRESS", "RESOLVED", "CLOSED"].map((s) => [s, 0]));
  for (const r of rows) out[r.status] = Number(r.count);
  return out;
};
