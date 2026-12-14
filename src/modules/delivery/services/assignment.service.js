import { Op } from "sequelize";
import sequelize from "../../../config/db.js";
import AppError from "../../../core/AppError.js";
import { DeliveryPartner, OrderAssignment } from "../models/index.js";
import { User, Role, Permission, isPlatform } from "../../authentication/index.js";
import { Order } from "../../orders/index.js";
import { Shop } from "../../shops/index.js";
import { notify } from "../../notifications/index.js";
import { getChannelProvider } from "../../collections/services/channels/index.js";
import { PARTNER_ROLE_KEY, ACTIVE_ORDER_STATUSES, ASSIGNABLE_STATUSES, ACTIVE_ASSIGNMENT, maxActiveAssignments, assignmentNotifyChannels } from "../config/delivery.options.js";
import { ensureProfile, getMyProfile, partnerOrders, changeAvailability } from "./partner.service.js";
import { setDeliveryStatus } from "./deliveryEvents.js";

// Order assignment (shop: delivery.assign; partner: delivery.update).
// Har assign / badalna / hatana / maanna / mana = OrderAssignment row (itihaas). Order wahi; orders.deliveryPartnerId
// sirf "abhi kiske paas" ka pointer. Ek order par ek hi chalu (PENDING / ACCEPTED): order row LOCK + partial unique index.
// Lock ka kram hamesha: pehle order, phir assignment (deadlock nahi).
// Availability: ACCEPTED delivery ho to BUSY, sab khatam to AVAILABLE (OFFLINE ko nahi chhoote).

const money = (v) => Math.round(Number(v || 0) * 100) / 100;
const canAssign = (actor) => isPlatform(actor) || (actor.role.scope === "shop" && actor.permissions.includes("delivery.assign"));
const orderNotFound = () => new AppError("Order not found", 404, { code: "ORDER_NOT_FOUND" });
const assignmentNotFound = () => new AppError("Assignment not found", 404, { code: "ASSIGNMENT_NOT_FOUND" });
const scopeOf = (actor, shopId) => (isPlatform(actor) ? (shopId ? { shopId } : {}) : { shopId: actor.shopId });

/** Partner ki availability: ACCEPTED assignment ho to BUSY, na ho to AVAILABLE (transaction ke andar) */
export const syncAvailability = async (userId, transaction) => {
  if (!userId) return;
  const profile = await ensureProfile(userId, transaction);
  const accepted = await OrderAssignment.count({ where: { partnerId: userId, status: "ACCEPTED" }, transaction });
  if (accepted > 0 && profile.availability === "AVAILABLE") await profile.update({ availability: "BUSY", availabilityChangedAt: new Date() }, { transaction });
  if (accepted === 0 && profile.availability === "BUSY") await profile.update({ availability: "AVAILABLE", availabilityChangedAt: new Date() }, { transaction });
};

const activeAssignment = (orderId, transaction) => OrderAssignment.findOne({ where: { orderId, status: ACTIVE_ASSIGNMENT }, lock: transaction?.LOCK.UPDATE, transaction });

const lockOrder = async (actor, orderId, transaction) => {
  if (!canAssign(actor)) throw orderNotFound();
  const order = await Order.findOne({ where: { id: orderId, ...scopeOf(actor) }, lock: transaction.LOCK.UPDATE, transaction });
  if (!order) throw orderNotFound();
  if (order.fulfillment !== "delivery") throw new AppError("This order is for shop pickup", 409, { code: "ORDER_NOT_DELIVERY" });
  if (!ASSIGNABLE_STATUSES.includes(order.status)) {
    throw new AppError("A partner can be changed only before the order leaves the shop", 409, { code: "ASSIGN_NOT_ALLOWED", params: { status: order.status } });
  }
  return order;
};

const roleInclude = { model: Role, as: "role", where: { key: PARTNER_ROLE_KEY }, attributes: [] };
const loadCount = (userId, transaction) => OrderAssignment.count({ where: { partnerId: userId, status: ACTIVE_ASSIGNMENT }, transaction });

// ---------- suchna ----------
const orderNote = (order, shop) => ({ orderId: order.id, orderNumber: order.orderNumber, shopName: shop?.name || null, city: order.deliveryAddress?.city || null, amount: money(order.grandTotal) });

/** Shop ke woh log jo assign karte hain (accept / reject ki suchna) */
const shopAssigners = (shopId, transaction) =>
  User.findAll({
    where: { shopId, status: "active" },
    attributes: ["id"],
    include: [{ model: Role, as: "role", attributes: [], required: true, include: [{ model: Permission, as: "permissions", attributes: [], where: { key: "delivery.assign" }, through: { attributes: [] } }] }],
    transaction,
  });

export const notifyShop = async (shopId, payload, transaction) => {
  for (const u of await shopAssigners(shopId, transaction)) await notify(u.id, { ...payload, dedupeKey: payload.dedupeKey ? `${payload.dedupeKey}:${u.id}` : null }, { transaction });
};

/** App ke alawa SMS / WhatsApp (best-effort, transaction ke baad; fail ho to sirf log) */
const sendExternal = async (partnerId, message) => {
  const channels = assignmentNotifyChannels();
  if (!channels.length) return;
  const user = await User.findByPk(partnerId, { attributes: ["phone", "email"] });
  for (const channel of channels) {
    const provider = getChannelProvider(channel);
    const to = channel === "email" ? user?.email : user?.phone;
    if (!provider || !to) continue;
    provider.send({ channel, to, message, subject: "New delivery" }).catch((err) => console.error(`[assignment] ${channel} notify failed:`, err.message));
  }
};

// ---------- shop: assign ----------
/** Is order ke liye partner: usi shop ke, chalu, verified, offline nahi; kitna kaam (capacity) ke saath */
export const assignableFor = async (actor, orderId) => {
  if (!canAssign(actor)) throw orderNotFound();
  const order = await Order.findOne({ where: { id: orderId, ...scopeOf(actor) }, attributes: ["id", "shopId"] });
  if (!order) throw orderNotFound();
  const current = await activeAssignment(order.id);
  const max = maxActiveAssignments();
  const users = await User.findAll({
    where: { shopId: order.shopId, status: "active" },
    include: [roleInclude, { model: DeliveryPartner, as: "deliveryProfile", required: true, where: { verificationStatus: "VERIFIED", availability: { [Op.ne]: "OFFLINE" } } }],
    attributes: { include: [[sequelize.literal(`(SELECT COUNT(*)::int FROM order_assignments a WHERE a.partner_id = "User"."id" AND a.status IN ('PENDING', 'ACCEPTED'))`), "load"]] },
    order: [["name", "ASC"]],
  });
  return users
    .map((u) => ({
      id: u.id,
      name: u.name,
      phone: u.phone,
      availability: u.deliveryProfile.availability,
      vehicleType: u.deliveryProfile.vehicleType,
      vehicleNumber: u.deliveryProfile.vehicleNumber,
      photoUrl: u.deliveryProfile.photoUrl,
      active: Number(u.get("load")),
      atCapacity: Number(u.get("load")) >= max,
      current: current?.partnerId === u.id,
    }))
    .sort((a, b) => (a.availability === "AVAILABLE" ? 0 : 1) - (b.availability === "AVAILABLE" ? 0 : 1) || a.active - b.active);
};

const cancelInside = async (assignment, actor, reason, transaction) => {
  await assignment.update({ status: "CANCELLED", cancelledAt: new Date(), cancelledBy: actor?.id || null, cancelReason: reason }, { transaction });
};

/**
 * Assign ya reassign (naya PENDING). Purana chalu assignment CANCELLED ("reassigned") + uske partner ko suchna.
 * Wahi partner pehle se -> ALREADY_ASSIGNED (dohraav nahi). Partner: usi shop ka, chalu, verified, offline nahi, capacity ke andar.
 */
export const assignOrder = async (actor, orderId, { partnerId, note }) => {
  const result = await sequelize.transaction(async (transaction) => {
    const order = await lockOrder(actor, orderId, transaction);
    const partner = await User.findOne({ where: { id: partnerId, shopId: order.shopId }, include: [roleInclude], transaction });
    if (!partner) {
      const err = new AppError("Choose a delivery partner of this shop", 400, { code: "PARTNER_INVALID" });
      err.details = { partnerId: "PARTNER_INVALID" };
      throw err;
    }
    const profile = await ensureProfile(partner.id, transaction);
    if (partner.status !== "active") throw new AppError("This partner's account is not active", 409, { code: "PARTNER_INACTIVE" });
    if (profile.verificationStatus !== "VERIFIED") throw new AppError("Verify this partner first", 409, { code: "PARTNER_NOT_VERIFIED" });
    if (profile.availability === "OFFLINE") throw new AppError("This partner is offline", 409, { code: "PARTNER_OFFLINE" });

    const current = await activeAssignment(order.id, transaction);
    if (current?.partnerId === partner.id) throw new AppError("This order is already with this partner", 409, { code: "ALREADY_ASSIGNED" });
    const max = maxActiveAssignments();
    if ((await loadCount(partner.id, transaction)) >= max) throw new AppError("This partner has too many deliveries", 409, { code: "PARTNER_AT_CAPACITY", params: { max } });

    const shop = await Shop.findByPk(order.shopId, { attributes: ["name"], transaction });
    const previous = current?.partnerId || null;
    if (current) {
      await cancelInside(current, actor, "reassigned", transaction);
      await notify(previous, { type: "assignment.cancelled", title: `Order ${order.orderNumber} was given to another partner`, link: "/dashboard/deliveries", data: { ...orderNote(order, shop), reason: "reassigned" }, dedupeKey: `assignment:${current.id}:cancelled` }, { transaction });
    }
    const now = new Date();
    const assignment = await OrderAssignment.create({ orderId: order.id, shopId: order.shopId, partnerId: partner.id, status: "PENDING", assignedBy: actor.id, assignedAt: now, note }, { transaction });
    await order.update({ deliveryPartnerId: partner.id, assignedAt: now }, { transaction });
    await setDeliveryStatus({ order, assignment, status: "ASSIGNED", actor, note }, transaction);
    if (previous) await syncAvailability(previous, transaction);
    await notify(partner.id, { type: "assignment.new", title: `New delivery: order ${order.orderNumber}`, link: "/dashboard/deliveries", data: { ...orderNote(order, shop), assignmentId: assignment.id }, dedupeKey: `assignment:${assignment.id}:new` }, { transaction });
    return { id: assignment.id, partnerId: partner.id, message: `AgriQuick: New delivery ${order.orderNumber} from ${shop?.name || "your shop"}. Open the app to accept.` };
  });
  await sendExternal(result.partnerId, result.message);
  return getAssignment(actor, result.id);
};

/** Shop: assignment hatao (maal nikalne se pehle). Order phir "unassigned". */
export const unassignOrder = async (actor, orderId, { reason } = {}) => {
  await sequelize.transaction(async (transaction) => {
    const order = await lockOrder(actor, orderId, transaction);
    const current = await activeAssignment(order.id, transaction);
    if (!current) throw new AppError("This order has no partner", 409, { code: "NOT_ASSIGNED" });
    await cancelInside(current, actor, reason || "removed", transaction);
    await order.update({ deliveryPartnerId: null, assignedAt: null }, { transaction });
    await syncAvailability(current.partnerId, transaction);
    const shop = await Shop.findByPk(order.shopId, { attributes: ["name"], transaction });
    await notify(current.partnerId, { type: "assignment.cancelled", title: `Order ${order.orderNumber} was taken back`, link: "/dashboard/deliveries", data: { ...orderNote(order, shop), reason: reason || "removed" }, dedupeKey: `assignment:${current.id}:cancelled` }, { transaction });
  });
  return { orderId, assigned: false };
};

// ---------- order ki haalat se (orders event, usi transaction) ----------
/** DELIVERED -> COMPLETED; CANCELLED -> assignment CANCELLED (+ partner ko suchna). Partner free. */
export const onOrderFinished = async (order, to, actor, transaction) => {
  const current = await activeAssignment(order.id, transaction);
  if (!current) return syncAvailability(order.deliveryPartnerId, transaction);
  if (to === "DELIVERED") await current.update({ status: "COMPLETED", completedAt: new Date() }, { transaction });
  else {
    await cancelInside(current, actor, "order_cancelled", transaction);
    const shop = await Shop.findByPk(order.shopId, { attributes: ["name"], transaction });
    await notify(current.partnerId, { type: "assignment.cancelled", title: `Order ${order.orderNumber} was cancelled`, link: "/dashboard/deliveries", data: { ...orderNote(order, shop), reason: "order_cancelled" }, dedupeKey: `assignment:${current.id}:cancelled` }, { transaction });
  }
  await syncAvailability(current.partnerId, transaction);
};

// ---------- bahar bhejne layak ----------
const include = [
  { model: Order, as: "order", attributes: ["id", "orderNumber", "status", "contactName", "contactPhone", "deliveryAddress", "grandTotal", "amountPaid", "itemCount", "createdAt"] },
  { model: User, as: "partner", attributes: ["id", "name", "phone"] },
  { model: User, as: "assigner", attributes: ["id", "name"] },
  { model: User, as: "canceller", attributes: ["id", "name"] },
  { model: Shop, as: "shop", attributes: ["id", "name"] },
];

const orderSummary = (o) =>
  o && {
    id: o.id,
    orderNumber: o.orderNumber,
    status: o.status,
    contactName: o.contactName,
    contactPhone: o.contactPhone,
    deliveryAddress: o.deliveryAddress,
    itemCount: o.itemCount,
    grandTotal: money(o.grandTotal),
    amountDue: Math.max(0, money(Number(o.grandTotal) - Number(o.amountPaid))),
    createdAt: o.createdAt,
  };

const serialize = (a) => ({
  id: a.id,
  status: a.status,
  order: orderSummary(a.order),
  shop: a.shop ? { id: a.shop.id, name: a.shop.name } : null,
  partner: a.partner ? { id: a.partner.id, name: a.partner.name, phone: a.partner.phone } : null,
  assignedBy: a.assigner ? { id: a.assigner.id, name: a.assigner.name } : null,
  assignedAt: a.assignedAt,
  note: a.note,
  respondedAt: a.respondedAt,
  rejectReason: a.rejectReason,
  cancelledAt: a.cancelledAt,
  cancelledBy: a.canceller ? { id: a.canceller.id, name: a.canceller.name } : null,
  cancelReason: a.cancelReason,
  completedAt: a.completedAt,
  deliveryStatus: a.deliveryStatus,
  deliveryStatusAt: a.deliveryStatusAt,
  pickedUpAt: a.pickedUpAt,
  failedAt: a.failedAt,
  failureReason: a.failureReason,
  failureNote: a.failureNote,
});

const historyScope = (actor, shopId) => {
  if (canAssign(actor)) return scopeOf(actor, shopId);
  if (actor.role.scope === "shop" && actor.permissions.includes("delivery.update")) return { partnerId: actor.id };
  throw new AppError("You do not have permission to do this", 403, { code: "PERMISSION_DENIED" });
};

export const getAssignment = async (actor, id) => {
  const a = await OrderAssignment.findOne({ where: { id, ...historyScope(actor) }, include });
  if (!a) throw assignmentNotFound();
  return serialize(a);
};

/** Itihaas: order / partner / status / tareekh (shop: apni shop; partner: apne) */
export const listAssignments = async (actor, { orderId, partnerId, status, from, to, shopId, page = 1, limit = 20 }) => {
  const where = { ...historyScope(actor, shopId) };
  if (orderId) where.orderId = orderId;
  if (partnerId && canAssign(actor)) where.partnerId = partnerId;
  if (status) where.status = status;
  if (from || to) where.assignedAt = { ...(from ? { [Op.gte]: new Date(`${from}T00:00:00+05:30`) } : {}), ...(to ? { [Op.lt]: new Date(new Date(`${to}T00:00:00+05:30`).getTime() + 86_400_000) } : {}) };
  const { rows, count } = await OrderAssignment.findAndCountAll({ where, include, order: [["assignedAt", "DESC"], ["id", "DESC"]], limit, offset: (page - 1) * limit });
  return { assignments: rows.map(serialize), pagination: { page, limit, total: count, pages: Math.max(1, Math.ceil(count / limit)) } };
};

/**
 * Assignment board (shop): khaali orders (ghar delivery, CONFIRMED..READY, koi partner nahi; pichhla "mana" bhi),
 * partner ke jawab ka intezaar (PENDING), maane hue (ACCEPTED, nikle hue samet) + ginti.
 */
export const getBoard = async (actor, { shopId }) => {
  if (!canAssign(actor)) throw new AppError("You do not have permission to do this", 403, { code: "PERMISSION_DENIED" });
  const scope = scopeOf(actor, shopId);
  const [unassignedOrders, pending, accepted] = await Promise.all([
    Order.findAll({
      where: { ...scope, fulfillment: "delivery", status: ASSIGNABLE_STATUSES, deliveryPartnerId: null },
      attributes: ["id", "orderNumber", "status", "contactName", "contactPhone", "deliveryAddress", "grandTotal", "amountPaid", "itemCount", "createdAt", "shopId"],
      order: [["createdAt", "ASC"]],
      limit: 100,
    }),
    OrderAssignment.findAll({ where: { ...scope, status: "PENDING" }, include, order: [["assignedAt", "ASC"]], limit: 100 }),
    OrderAssignment.findAll({ where: { ...scope, status: "ACCEPTED" }, include, order: [["assignedAt", "ASC"]], limit: 100 }),
  ]);
  // Khaali orders par aakhri "mana" ya "fail" (kisne, kyun) -> dobara dene mein madad
  const rejected = unassignedOrders.length
    ? await OrderAssignment.findAll({
        where: { orderId: unassignedOrders.map((o) => o.id), status: ["REJECTED", "FAILED"] },
        include: [{ model: User, as: "partner", attributes: ["id", "name"] }],
        order: [["updatedAt", "DESC"]],
      })
    : [];
  const lastRejection = new Map();
  for (const r of rejected) {
    if (lastRejection.has(r.orderId)) continue;
    const failed = r.status === "FAILED";
    lastRejection.set(r.orderId, { type: failed ? "failed" : "rejected", partner: r.partner?.name, reason: failed ? r.failureNote : r.rejectReason, failureReason: failed ? r.failureReason : null, at: failed ? r.failedAt : r.respondedAt });
  }

  const acceptedList = accepted.map(serialize);
  return {
    counts: {
      unassigned: unassignedOrders.length,
      pending: pending.length,
      accepted: acceptedList.filter((a) => a.order?.status !== "OUT_FOR_DELIVERY").length,
      outForDelivery: acceptedList.filter((a) => a.order?.status === "OUT_FOR_DELIVERY").length,
    },
    unassigned: unassignedOrders.map((o) => ({ ...orderSummary(o), lastRejection: lastRejection.get(o.id) || null })),
    pending: pending.map(serialize),
    accepted: acceptedList,
  };
};

// ---------- delivery partner khud ----------
const assertPartner = (actor) => {
  if (actor.role.scope !== "shop" || !actor.permissions.includes("delivery.update")) {
    throw new AppError("You do not have permission to do this", 403, { code: "PERMISSION_DENIED" });
  }
};

export const myProfile = async (actor) => {
  assertPartner(actor);
  return getMyProfile(actor);
};

export const myOrders = async (actor, query) => {
  assertPartner(actor);
  return partnerOrders(actor.id, query);
};

/** Naye assignment (PENDING) + chal rahe (ACCEPTED) */
export const myAssignments = async (actor, { status }) => {
  assertPartner(actor);
  const rows = await OrderAssignment.findAll({ where: { partnerId: actor.id, status: status || ACTIVE_ASSIGNMENT }, include, order: [["assignedAt", "ASC"]], limit: 100 });
  return rows.map(serialize);
};

/** Partner ka jawab: lock (order, phir assignment), sirf PENDING. Shop ko suchna. */
const respond = async (actor, id, apply) => {
  assertPartner(actor);
  const found = await OrderAssignment.findOne({ where: { id, partnerId: actor.id }, attributes: ["id", "orderId"] });
  if (!found) throw assignmentNotFound();
  await sequelize.transaction(async (transaction) => {
    const order = await Order.findByPk(found.orderId, { lock: transaction.LOCK.UPDATE, transaction });
    const assignment = await OrderAssignment.findByPk(found.id, { lock: transaction.LOCK.UPDATE, transaction });
    if (assignment.status !== "PENDING") throw new AppError("This assignment is no longer waiting for you", 409, { code: "ASSIGNMENT_NOT_PENDING", params: { status: assignment.status } });
    await apply(order, assignment, transaction);
  });
  return getAssignment(actor, id);
};

export const acceptAssignment = (actor, id) =>
  respond(actor, id, async (order, assignment, transaction) => {
    const user = await User.findByPk(actor.id, { transaction });
    const profile = await ensureProfile(actor.id, transaction);
    if (user.status !== "active" || profile.verificationStatus !== "VERIFIED") throw new AppError("Your account cannot take deliveries now", 409, { code: "PARTNER_NOT_VERIFIED" });
    await assignment.update({ status: "ACCEPTED", respondedAt: new Date() }, { transaction });
    await setDeliveryStatus({ order, assignment, status: "ACCEPTED", actor }, transaction);
    await syncAvailability(actor.id, transaction);
    await notifyShop(order.shopId, { type: "assignment.accepted", title: `${user.name || "Partner"} accepted order ${order.orderNumber}`, link: `/dashboard/orders/details?id=${order.id}`, data: { orderId: order.id, orderNumber: order.orderNumber, partnerName: user.name }, dedupeKey: `assignment:${assignment.id}:accepted` }, transaction);
  });

/** Mana: wajah zaroori; order phir khaali (board par "mana kiya" ke saath) */
export const rejectAssignment = (actor, id, { reason }) =>
  respond(actor, id, async (order, assignment, transaction) => {
    await assignment.update({ status: "REJECTED", respondedAt: new Date(), rejectReason: reason }, { transaction });
    if (order.deliveryPartnerId === actor.id) await order.update({ deliveryPartnerId: null, assignedAt: null }, { transaction });
    await syncAvailability(actor.id, transaction);
    await notifyShop(order.shopId, { type: "assignment.rejected", title: `${actor.name || "Partner"} rejected order ${order.orderNumber}`, link: "/dashboard/assignments", data: { orderId: order.id, orderNumber: order.orderNumber, partnerName: actor.name, reason }, dedupeKey: `assignment:${assignment.id}:rejected` }, transaction);
  });

/** Partner: AVAILABLE / OFFLINE (BUSY apne aap) */
export const setMyAvailability = async (actor, { availability }) => {
  assertPartner(actor);
  if (availability === "BUSY") throw new AppError("Busy is set automatically", 400, { code: "AVAILABILITY_INVALID" });
  const user = await User.findByPk(actor.id);
  const profile = await ensureProfile(actor.id);
  await changeAvailability(user, profile, availability);
  if (availability === "AVAILABLE") await sequelize.transaction((t) => syncAvailability(actor.id, t)); // delivery chal rahi ho to BUSY
  return getMyProfile(actor);
};

/**
 * Purane data ke liye (is module se pehle seedhe assign hue chal rahe orders): ACCEPTED assignment row.
 * Idempotent: jis order ka chalu assignment hai use nahi chhoota.
 */
export const backfillAssignments = async () => {
  const orders = await Order.findAll({
    where: { deliveryPartnerId: { [Op.ne]: null }, status: ACTIVE_ORDER_STATUSES, id: { [Op.notIn]: sequelize.literal(`(SELECT order_id FROM order_assignments WHERE status IN ('PENDING', 'ACCEPTED'))`) } },
    attributes: ["id", "shopId", "deliveryPartnerId", "assignedAt", "createdAt"],
  });
  for (const o of orders) {
    await OrderAssignment.create({ orderId: o.id, shopId: o.shopId, partnerId: o.deliveryPartnerId, status: "ACCEPTED", assignedAt: o.assignedAt || o.createdAt, respondedAt: o.assignedAt || o.createdAt, note: "Migrated" }).catch(() => {});
  }
  return orders.length;
};
