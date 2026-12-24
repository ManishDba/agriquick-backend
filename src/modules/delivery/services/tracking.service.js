import { Op } from "sequelize";
import sequelize from "../../../config/db.js";
import AppError from "../../../core/AppError.js";
import { DeliveryPartner, OrderAssignment, DeliveryEvent, DeliveryLocation, DropLocation, DeliveryProof } from "../models/index.js";
import { User, isPlatform } from "../../authentication/index.js";
import { Order, deliveryStatusChange, deliveryFailedReturn, getOrder } from "../../orders/index.js";
import { Shop } from "../../shops/index.js";
import { setDeliveryStatus } from "./deliveryEvents.js";
import { customerOtp } from "./deliveryOtp.js";
import { syncAvailability, notifyShop } from "./assignment.service.js";
import { ensureProfile, getMyProfile } from "./partner.service.js";
import {
  DELIVERY_FLOW,
  ON_THE_WAY,
  ACTIVE_ASSIGNMENT,
  LOCATION_MIN_INTERVAL_SEC,
  LOCATION_STALE_SEC,
  TRAIL_LIMIT,
  locationRetentionHours,
  deliveryProofRequired,
  otpLength,
} from "../config/delivery.options.js";

// Delivery tracking:
//   partner (delivery.update): apne MAANE hue assignment par kadam (PICKED_UP .. DELIVERED / FAILED), live GPS (sahmati ke saath)
//   customer (order.view, self): apne order ki tracking, apni marzi se ghar ki location (drop pin)
//   shop (delivery.assign): apni shop ke orders ki tracking
// Order ka status orders module hi badalta hai (stock / itihaas / event wahi): PICKED_UP -> OUT_FOR_DELIVERY,
// DELIVERED -> DELIVERED, FAILED -> maal wapas, order READY (deliveryFailedReturn).
// Lock ka kram (assignment module jaisa): pehle order, phir assignment.

const num = (v) => (v === null || v === undefined ? null : Number(v));
const orderNotFound = () => new AppError("Order not found", 404, { code: "ORDER_NOT_FOUND" });
const assignmentNotFound = () => new AppError("Assignment not found", 404, { code: "ASSIGNMENT_NOT_FOUND" });
const isPartner = (actor) => actor.role.scope === "shop" && actor.permissions.includes("delivery.update");
const canAssign = (actor) => isPlatform(actor) || (actor.role.scope === "shop" && actor.permissions.includes("delivery.assign"));
const isCustomer = (actor) => actor.role.scope === "self";

const assertPartner = (actor) => {
  if (!isPartner(actor)) throw new AppError("You do not have permission to do this", 403, { code: "PERMISSION_DENIED" });
};

// ---------- partner: delivery ke kadam ----------
/** Partner ka assignment (order, phir assignment LOCK) + niyam: ACCEPTED, kram DELIVERY_FLOW, uthane se pehle order taiyar */
export const lockPartnerStep = async (actor, assignmentId, status, transaction) => {
  const found = await OrderAssignment.findOne({ where: { id: assignmentId, partnerId: actor.id }, attributes: ["id", "orderId"], transaction });
  if (!found) throw assignmentNotFound();
  const order = await Order.findByPk(found.orderId, { lock: transaction.LOCK.UPDATE, transaction });
  const assignment = await OrderAssignment.findByPk(found.id, { lock: transaction.LOCK.UPDATE, transaction });
  if (assignment.status !== "ACCEPTED") {
    throw new AppError("Accept this delivery first", 409, { code: "ASSIGNMENT_NOT_ACCEPTED", params: { status: assignment.status } });
  }
  if (!(DELIVERY_FLOW[assignment.deliveryStatus] || []).includes(status)) {
    throw new AppError("This status change is not allowed", 409, { code: "DELIVERY_STATUS_NOT_ALLOWED", params: { from: assignment.deliveryStatus, to: status } });
  }
  if (status === "PICKED_UP" && !["READY", "OUT_FOR_DELIVERY"].includes(order.status)) {
    throw new AppError("The shop has not packed this order yet", 409, { code: "ORDER_NOT_READY", params: { status: order.status } });
  }
  return { order, assignment };
};

/** Kadam lagao (lockPartnerStep ke baad, usi transaction): haalat + itihaas + suchna -> order ka status (orders module) */
export const applyPartnerStep = async ({ actor, order, assignment, status, note, reason, point }, transaction) => {
  // Location sirf tab jab partner ne sahmati di ho (warna jo aaya use chhod do)
  const profile = await ensureProfile(actor.id, transaction);
  const where = profile.locationSharing ? point : null;

  // Pehle delivery haalat (orders ka event aaye to listener ko pata ho ki ye partner ka kadam hai)
  await setDeliveryStatus({ order, assignment, status, actor, note, reason, point: where }, transaction);
  // Kadam ki location live ping bhi (uthane ke samay ke baad: customer ke raaste mein gine)
  if (where) await DeliveryLocation.create({ partnerId: actor.id, ...where, recordedAt: new Date() }, { transaction });

  if (status === "PICKED_UP" && order.status === "READY") await deliveryStatusChange(actor, order.id, { status: "OUT_FOR_DELIVERY", note }, { transaction });
  if (status === "DELIVERED") await deliveryStatusChange(actor, order.id, { status: "DELIVERED", note }, { transaction }); // -> assignment COMPLETED (listener)
  if (status === "FAILED") {
    await deliveryFailedReturn(actor, order.id, { note: note ? `Delivery failed (${reason}): ${note}` : `Delivery failed (${reason})` }, { transaction });
    await assignment.update({ status: "FAILED", otpCipher: null }, { transaction });
    await syncAvailability(actor.id, transaction);
    await notifyShop(
      order.shopId,
      {
        type: "delivery.failed",
        title: `Delivery failed: order ${order.orderNumber}`,
        link: "/dashboard/assignments",
        data: { orderId: order.id, orderNumber: order.orderNumber, partnerName: actor.name, reason, note },
        dedupeKey: `delivery:${assignment.id}:failed`,
      },
      transaction
    );
  }
};

/**
 * Partner apne MAANE hue assignment ki haalat badle. Kram DELIVERY_FLOW (beech ke kadam chhod sakta hai).
 * "Pahuncha" (DELIVERED) proof ke saath hi (proof.service confirmDelivery: OTP + receiver), jab tak
 * DELIVERY_PROOF_REQUIRED=false na ho.
 */
export const updateDeliveryStatus = async (actor, assignmentId, { status, note, reason, point }) => {
  assertPartner(actor);
  if (status === "DELIVERED" && deliveryProofRequired()) {
    throw new AppError("Confirm the delivery with the customer's OTP", 409, { code: "DELIVERY_CONFIRMATION_REQUIRED" });
  }
  const orderId = await sequelize.transaction(async (transaction) => {
    const { order, assignment } = await lockPartnerStep(actor, assignmentId, status, transaction);
    await applyPartnerStep({ actor, order, assignment, status, note, reason, point }, transaction);
    return order.id;
  });
  return getTracking(actor, orderId);
};

// Purana rasta (/me/orders/:orderId/status, OUT_FOR_DELIVERY / DELIVERED): naye kadmon par
const LEGACY = { OUT_FOR_DELIVERY: "PICKED_UP", DELIVERED: "DELIVERED" };
export const updateMyOrderDelivery = async (actor, orderId, { status, note }) => {
  assertPartner(actor);
  const accepted = await OrderAssignment.findOne({ where: { orderId, partnerId: actor.id, status: "ACCEPTED" }, attributes: ["id"] });
  if (!accepted) throw new AppError("Accept this delivery first", 409, { code: "ASSIGNMENT_NOT_ACCEPTED" });
  await updateDeliveryStatus(actor, accepted.id, { status: LEGACY[status], note, reason: null, point: null });
  return getOrder(actor, orderId);
};

/** Shop ne order seedha OUT_FOR_DELIVERY / DELIVERED kiya (orders event, usi transaction): delivery haalat bhi */
export const onOrderStatusFromShop = async (order, to, actor, transaction) => {
  if (to !== "OUT_FOR_DELIVERY" && to !== "DELIVERED") return;
  const assignment = await OrderAssignment.findOne({ where: { orderId: order.id, status: ACTIVE_ASSIGNMENT }, lock: transaction.LOCK.UPDATE, transaction });
  if (!assignment) return;
  if (to === "OUT_FOR_DELIVERY" && ["ASSIGNED", "ACCEPTED"].includes(assignment.deliveryStatus) && assignment.status === "ACCEPTED") {
    await setDeliveryStatus({ order, assignment, status: "PICKED_UP", actor, note: "Marked by shop" }, transaction);
  }
  if (to === "DELIVERED" && assignment.deliveryStatus !== "DELIVERED") {
    await setDeliveryStatus({ order, assignment, status: "DELIVERED", actor, note: "Marked by shop" }, transaction);
  }
};

// ---------- partner: live GPS ----------
/** Sahmati chalu / band. Band karte hi purani location mita do. */
export const setLocationSharing = async (actor, { enabled }) => {
  assertPartner(actor);
  const profile = await ensureProfile(actor.id);
  await sequelize.transaction(async (transaction) => {
    await profile.update({ locationSharing: enabled, locationConsentAt: enabled ? new Date() : null }, { transaction });
    if (!enabled) await DeliveryLocation.destroy({ where: { partnerId: actor.id }, transaction });
  });
  return getMyProfile(actor);
};

/** Ek GPS ping: sahmati + chal rahi (ACCEPTED) delivery zaroori. Bahut jaldi-jaldi aaye to chhod do (saved: false). */
export const recordLocation = async (actor, point) => {
  assertPartner(actor);
  const profile = await ensureProfile(actor.id);
  if (!profile.locationSharing) throw new AppError("Turn on location sharing first", 409, { code: "LOCATION_CONSENT_REQUIRED" });
  const active = await OrderAssignment.count({ where: { partnerId: actor.id, status: "ACCEPTED" } });
  if (!active) throw new AppError("You have no delivery in progress", 409, { code: "NO_ACTIVE_DELIVERY" });
  const last = await DeliveryLocation.findOne({ where: { partnerId: actor.id }, order: [["recordedAt", "DESC"]], attributes: ["recordedAt"] });
  const now = new Date();
  if (last && now - last.recordedAt < LOCATION_MIN_INTERVAL_SEC * 1000) return { saved: false, nextInSec: LOCATION_MIN_INTERVAL_SEC };
  await DeliveryLocation.create({ partnerId: actor.id, ...point, recordedAt: now });
  return { saved: true, nextInSec: LOCATION_MIN_INTERVAL_SEC };
};

// ---------- customer: ghar ki location (apni marzi) ----------
const customerOrder = async (actor, orderId) => {
  if (!isCustomer(actor)) throw orderNotFound();
  const order = await Order.findOne({ where: { id: orderId, customerId: actor.id }, attributes: ["id", "status", "fulfillment"] });
  if (!order) throw orderNotFound();
  return order;
};

export const setDropLocation = async (actor, orderId, point) => {
  const order = await customerOrder(actor, orderId);
  if (order.fulfillment !== "delivery") throw new AppError("This order is for shop pickup", 409, { code: "ORDER_NOT_DELIVERY" });
  if (["DELIVERED", "CANCELLED"].includes(order.status)) throw new AppError("This order is already closed", 409, { code: "ORDER_CLOSED" });
  await DropLocation.upsert({ orderId: order.id, lat: point.lat, lng: point.lng, accuracy: point.accuracy, consentAt: new Date() });
  return getTracking(actor, orderId);
};

export const removeDropLocation = async (actor, orderId) => {
  const order = await customerOrder(actor, orderId);
  await DropLocation.destroy({ where: { orderId: order.id } });
  return getTracking(actor, orderId);
};

// ---------- tracking dekhna ----------
/** Kaun dekh sakta hai: customer (apna), shop (apni shop, delivery.assign), partner (jisko kabhi mila) */
const viewerOf = async (actor, orderId) => {
  if (isCustomer(actor)) return { role: "customer", where: { id: orderId, customerId: actor.id } };
  if (canAssign(actor)) return { role: "shop", where: { id: orderId, ...(isPlatform(actor) ? {} : { shopId: actor.shopId }) } };
  if (isPartner(actor)) {
    const mine = await OrderAssignment.count({ where: { orderId, partnerId: actor.id } });
    if (mine) return { role: "partner", where: { id: orderId, shopId: actor.shopId } };
  }
  throw orderNotFound();
};

const point = (p) => p && { lat: num(p.lat), lng: num(p.lng) };

export const getTracking = async (actor, orderId) => {
  const viewer = await viewerOf(actor, orderId);
  const order = await Order.findOne({
    where: viewer.where,
    attributes: ["id", "orderNumber", "status", "fulfillment", "shopId", "contactName", "contactPhone", "deliveryAddress", "createdAt", "deliveredAt", "grandTotal", "returnTotal", "amountPaid"],
    include: [{ model: Shop, as: "shop", attributes: ["id", "name", "phone"] }],
  });
  if (!order) throw orderNotFound();
  const showLocations = viewer.role !== "customer"; // kadmon ki location sirf shop / partner ko

  const assignments = await OrderAssignment.findAll({
    where: { orderId: order.id, ...(viewer.role === "partner" ? { partnerId: actor.id } : {}) },
    include: [{ model: User, as: "partner", attributes: ["id", "name", "phone"], include: [{ model: DeliveryPartner, as: "deliveryProfile", attributes: ["vehicleType", "vehicleNumber", "photoUrl", "locationSharing"] }] }],
    order: [["assignedAt", "DESC"], ["id", "DESC"]],
  });
  // Abhi wala (chalu) ya aakhri (pahuncha / fail); customer ko sirf maane hue (PENDING / mana nahi)
  const visible = viewer.role === "customer" ? assignments.filter((a) => a.status !== "PENDING" && a.status !== "REJECTED" && a.deliveryStatus !== "ASSIGNED") : assignments;
  const current = visible.find((a) => ACTIVE_ASSIGNMENT.includes(a.status)) || visible.find((a) => ["COMPLETED", "FAILED"].includes(a.status)) || null;

  const events = await DeliveryEvent.findAll({
    where: { orderId: order.id, ...(viewer.role === "customer" ? { status: { [Op.ne]: "ASSIGNED" } } : {}), ...(viewer.role === "partner" ? { assignmentId: assignments.map((a) => a.id) } : {}) },
    include: [{ model: User, as: "actor", attributes: ["id", "name"] }],
    order: [["createdAt", "ASC"], ["id", "ASC"]],
  });
  const partnerIds = new Map(assignments.map((a) => [a.id, a.partnerId]));

  // Live location: chalu delivery + partner ki sahmati. Customer ko sirf raste mein (uthane se pahunchne tak).
  let live = null;
  let trail = [];
  let liveState = "none";
  const profile = current?.partner?.deliveryProfile;
  if (current && current.status === "ACCEPTED") {
    const visibleNow = viewer.role === "customer" ? ON_THE_WAY.includes(current.deliveryStatus) : true;
    if (!visibleNow) liveState = "not_started";
    else if (!profile?.locationSharing) liveState = "sharing_off";
    else {
      const since = current.pickedUpAt || current.respondedAt || current.assignedAt;
      const rows = await DeliveryLocation.findAll({
        where: { partnerId: current.partnerId, recordedAt: { [Op.gte]: since } },
        order: [["recordedAt", "DESC"]],
        limit: TRAIL_LIMIT,
        attributes: ["lat", "lng", "accuracy", "heading", "speed", "recordedAt"],
      });
      if (rows.length) {
        const last = rows[0];
        live = { lat: num(last.lat), lng: num(last.lng), accuracy: last.accuracy, heading: last.heading, speed: last.speed, recordedAt: last.recordedAt, stale: Date.now() - last.recordedAt > LOCATION_STALE_SEC * 1000 };
        trail = rows.reverse().map((r) => [num(r.lat), num(r.lng)]);
        liveState = live.stale ? "stale" : "live";
      } else liveState = "waiting";
    }
  } else if (current) liveState = "finished";

  // Ghar ki location: customer (apni), shop, aur abhi wala partner
  const showDrop = viewer.role !== "partner" || (current && current.partnerId === actor.id && current.status === "ACCEPTED");
  const drop = showDrop ? await DropLocation.findByPk(order.id) : null;
  // Confirmation: customer ko apna delivery OTP (raste mein); sab ko "proof hai?"
  const otp = viewer.role === "customer" ? await customerOtp(current) : null;
  const proofAvailable = order.status === "DELIVERED" && (await DeliveryProof.count({ where: { orderId: order.id } })) > 0;

  return {
    viewer: viewer.role,
    order: {
      id: order.id,
      orderNumber: order.orderNumber,
      status: order.status,
      fulfillment: order.fulfillment,
      contactName: order.contactName,
      contactPhone: viewer.role === "customer" ? undefined : order.contactPhone,
      deliveryAddress: order.deliveryAddress,
      createdAt: order.createdAt,
      deliveredAt: order.deliveredAt,
      amountDue: Math.max(0, Math.round((Number(order.grandTotal) - Number(order.returnTotal) - Number(order.amountPaid)) * 100) / 100),
      shop: order.shop ? { id: order.shop.id, name: order.shop.name, phone: order.shop.phone } : null,
    },
    delivery: current && {
      assignmentId: current.id,
      status: current.status,
      deliveryStatus: current.deliveryStatus,
      deliveryStatusAt: current.deliveryStatusAt,
      pickedUpAt: current.pickedUpAt,
      completedAt: current.completedAt,
      failedAt: current.failedAt,
      failureReason: current.failureReason,
      failureNote: current.failureNote,
      partner: current.partner && {
        id: current.partner.id,
        name: current.partner.name,
        // Customer ko partner ka number sirf delivery chalte hue
        phone: viewer.role !== "customer" || current.status === "ACCEPTED" ? current.partner.phone : null,
        vehicleType: profile?.vehicleType || null,
        vehicleNumber: profile?.vehicleNumber || null,
        photoUrl: profile?.photoUrl || null,
      },
    },
    timeline: events.map((e) => ({
      id: e.id,
      status: e.status,
      at: e.createdAt,
      note: e.note,
      reason: e.reason,
      by: e.actor ? { id: e.actor.id, name: e.actor.name, isPartner: e.actor.id === partnerIds.get(e.assignmentId) } : null,
      ...(showLocations && e.lat !== null ? { location: point(e) } : {}),
    })),
    live,
    liveState,
    trail,
    drop: drop && { lat: num(drop.lat), lng: num(drop.lng), accuracy: drop.accuracy, consentAt: drop.consentAt },
    canShareDrop: viewer.role === "customer" && order.fulfillment === "delivery" && !["DELIVERED", "CANCELLED"].includes(order.status),
    refreshSec: LOCATION_MIN_INTERVAL_SEC + 5,
    otp,
    proofAvailable,
    proofRequired: deliveryProofRequired(),
    otpLength: deliveryProofRequired() ? otpLength() : null,
  };
};

// ---------- safai + purana data ----------
/** Purani partner location aur band orders ki ghar-location mita do (har ghante) */
export const purgeLocations = async () => {
  const cutoff = new Date(Date.now() - locationRetentionHours() * 3_600_000);
  const pings = await DeliveryLocation.destroy({ where: { recordedAt: { [Op.lt]: cutoff } } });
  const drops = await DropLocation.destroy({
    where: { updatedAt: { [Op.lt]: cutoff }, orderId: { [Op.in]: sequelize.literal(`(SELECT id FROM orders WHERE status IN ('DELIVERED', 'CANCELLED'))`) } },
  });
  return { pings, drops };
};

/** Is module se pehle ke assignments: deliveryStatus sahi karo (idempotent) */
export const backfillDeliveryStatus = async () => {
  const [, a] = await sequelize.query(
    `UPDATE order_assignments a SET delivery_status = CASE WHEN o.status = 'OUT_FOR_DELIVERY' THEN 'PICKED_UP' ELSE 'ACCEPTED' END::enum_order_assignments_delivery_status
       FROM orders o WHERE o.id = a.order_id AND a.status = 'ACCEPTED' AND a.delivery_status = 'ASSIGNED'`
  );
  const [, b] = await sequelize.query(`UPDATE order_assignments SET delivery_status = 'DELIVERED' WHERE status = 'COMPLETED' AND delivery_status <> 'DELIVERED'`);
  return (a?.rowCount || 0) + (b?.rowCount || 0);
};
