import { DeliveryEvent } from "../models/index.js";
import { notify } from "../../notifications/index.js";
import { deliveryProofRequired } from "../config/delivery.options.js";
import { issueOtp, sendOtpAfterCommit } from "./deliveryOtp.js";

// Delivery ki haalat badalne ka ek hi rasta (assign, accept, partner ke kadam, shop ka seedha badlaav):
// assignment.deliveryStatus + itihaas (delivery_events) + customer ko suchna. Hamesha bulane wale ki transaction mein.

const STAMP = { PICKED_UP: "pickedUpAt", FAILED: "failedAt" };

// Customer ko kis kadam par suchna (ASSIGNED par nahi: partner ne abhi maana nahi).
// App / SMS / WhatsApp / email: notifications ke templates (delivery.status.<KADAM>) + customer ki pasand.
const CUSTOMER_NOTIFY = ["ACCEPTED", "PICKED_UP", "IN_TRANSIT", "ARRIVING", "DELIVERED", "FAILED"];

const notifyCustomer = async (order, assignment, status, reason, transaction) => {
  if (!CUSTOMER_NOTIFY.includes(status) || !order.customerId) return;
  await notify(
    order.customerId,
    {
      type: "delivery.status",
      title: `Order ${order.orderNumber}: ${status.replace(/_/g, " ").toLowerCase()}`,
      link: `/dashboard/orders/track?id=${order.id}`,
      data: { orderId: order.id, orderNumber: order.orderNumber, status, reason: reason || null },
      shopId: order.shopId,
      to: { phone: order.contactPhone }, // order par diya mobile (SMS / WhatsApp)
      dedupeKey: `delivery:${assignment.id}:${status}`,
    },
    { transaction }
  );
};

/**
 * Assignment ki delivery haalat lagao + itihaas + customer ko suchna.
 * extra: { note, reason, point: { lat, lng } } (point sirf tab jab partner location share kar raha ho)
 */
export const setDeliveryStatus = async ({ order, assignment, status, actor, note = null, reason = null, point = null }, transaction) => {
  const now = new Date();
  const changes = { deliveryStatus: status, deliveryStatusAt: now };
  if (STAMP[status]) changes[STAMP[status]] = now;
  if (status === "FAILED") Object.assign(changes, { failureReason: reason, failureNote: note });
  if (status === "DELIVERED" || status === "FAILED") changes.otpCipher = null; // kaam khatam: OTP mita do
  await assignment.update(changes, { transaction });
  // Maal nikla: customer ke liye delivery OTP (app mein + SMS / email; partner ko milne par batata hai)
  if (status === "PICKED_UP" && deliveryProofRequired()) {
    const code = await issueOtp(assignment, transaction);
    sendOtpAfterCommit({ order, assignment, code }, transaction);
  }
  await DeliveryEvent.create(
    { assignmentId: assignment.id, orderId: order.id, status, note, reason, actorId: actor?.id || null, lat: point?.lat ?? null, lng: point?.lng ?? null },
    { transaction }
  );
  await notifyCustomer(order, assignment, status, reason, transaction);
};
