import { DeliveryEvent } from "../models/index.js";
import { User } from "../../authentication/index.js";
import { notify } from "../../notifications/index.js";
import { getChannelProvider } from "../../collections/services/channels/index.js";
import { TRACKING_EXTERNAL_STATUSES, trackingNotifyChannels } from "../config/delivery.options.js";

// Delivery ki haalat badalne ka ek hi rasta (assign, accept, partner ke kadam, shop ka seedha badlaav):
// assignment.deliveryStatus + itihaas (delivery_events) + customer ko suchna. Hamesha bulane wale ki transaction mein.

const STAMP = { PICKED_UP: "pickedUpAt", FAILED: "failedAt" };

// Customer ko kis kadam par suchna (ASSIGNED par nahi: partner ne abhi maana nahi)
const CUSTOMER_NOTIFY = ["ACCEPTED", "PICKED_UP", "IN_TRANSIT", "ARRIVING", "DELIVERED", "FAILED"];

const EXTERNAL_TEXT = {
  PICKED_UP: (o) => `AgriQuick: Your order ${o.orderNumber} is on the way.`,
  ARRIVING: (o) => `AgriQuick: Your order ${o.orderNumber} is arriving soon. Please keep your phone handy.`,
  DELIVERED: (o) => `AgriQuick: Your order ${o.orderNumber} has been delivered. Thank you!`,
  FAILED: (o) => `AgriQuick: We could not deliver your order ${o.orderNumber} today. The shop will contact you.`,
};

/** SMS / WhatsApp / email: transaction pakki hone ke BAAD (rollback par kuch nahi jaata), fail ho to sirf log */
const sendExternalAfterCommit = (order, status, transaction) => {
  const channels = trackingNotifyChannels();
  if (!channels.length || !TRACKING_EXTERNAL_STATUSES.includes(status)) return;
  transaction.afterCommit(async () => {
    try {
      const customer = await User.findByPk(order.customerId, { attributes: ["email"] });
      const message = EXTERNAL_TEXT[status](order);
      for (const channel of channels) {
        const provider = getChannelProvider(channel);
        const to = channel === "email" ? customer?.email : order.contactPhone;
        if (!provider || !to) continue;
        await provider.send({ channel, to, message, subject: `Order ${order.orderNumber}` }).catch((err) => console.error(`[tracking] ${channel} notify failed:`, err.message));
      }
    } catch (err) {
      console.error("[tracking] notify failed:", err.message);
    }
  });
};

const notifyCustomer = async (order, assignment, status, reason, transaction) => {
  if (!CUSTOMER_NOTIFY.includes(status) || !order.customerId) return;
  await notify(
    order.customerId,
    {
      type: "delivery.status",
      title: `Order ${order.orderNumber}: ${status.replace(/_/g, " ").toLowerCase()}`,
      link: `/dashboard/orders/track?id=${order.id}`,
      data: { orderId: order.id, orderNumber: order.orderNumber, status, reason: reason || null },
      dedupeKey: `delivery:${assignment.id}:${status}`,
    },
    { transaction }
  );
  sendExternalAfterCommit(order, status, transaction);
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
  await assignment.update(changes, { transaction });
  await DeliveryEvent.create(
    { assignmentId: assignment.id, orderId: order.id, status, note, reason, actorId: actor?.id || null, lat: point?.lat ?? null, lng: point?.lng ?? null },
    { transaction }
  );
  await notifyCustomer(order, assignment, status, reason, transaction);
};
