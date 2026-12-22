// Razorpay jaisa signature + webhook format (razorpay aur mock dono isi se).
import crypto from "node:crypto";

export const hmacHex = (secret, data) => crypto.createHmac("sha256", secret).update(data).digest("hex");

/** Signature ki tulna (timing-safe) */
export const sameSignature = (expected, given) =>
  typeof given === "string" && given.length === expected.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(given));

/** Checkout ke baad: HMAC(order_id|payment_id, key secret) */
export const checkoutSignature = (secret, gatewayOrderId, gatewayPaymentId) => hmacHex(secret, `${gatewayOrderId}|${gatewayPaymentId}`);

/**
 * Webhook body -> ek jaisa event:
 *   { type: "payment.success" | "payment.authorized" | "payment.failed" | "refund.success" | "refund.failed" | "ignored", ... }
 * payment.authorized = bank ne paisa rok liya, abhi liya NAHI (capture baaki) -> order PAID nahi hota.
 * Rakam rupaye mein (gateway paise mein bhejta hai).
 */
export const parseEvent = (body) => {
  const name = body?.event;
  const pay = body?.payload?.payment?.entity;
  const refund = body?.payload?.refund?.entity;
  if ((name === "payment.captured" || name === "order.paid") && pay) {
    return { type: "payment.success", gatewayOrderId: pay.order_id, gatewayPaymentId: pay.id, amount: Number(pay.amount) / 100 };
  }
  if (name === "payment.authorized" && pay) {
    return { type: "payment.authorized", gatewayOrderId: pay.order_id, gatewayPaymentId: pay.id, amount: Number(pay.amount) / 100 };
  }
  if (name === "payment.failed" && pay) {
    return { type: "payment.failed", gatewayOrderId: pay.order_id, gatewayPaymentId: pay.id, reason: pay.error_description || pay.error_reason || null };
  }
  if (name === "refund.processed" && refund) return { type: "refund.success", gatewayRefundId: refund.id, gatewayPaymentId: refund.payment_id };
  if (name === "refund.failed" && refund) return { type: "refund.failed", gatewayRefundId: refund.id, gatewayPaymentId: refund.payment_id };
  return { type: "ignored", event: name || null, gatewayOrderId: pay?.order_id, gatewayPaymentId: pay?.id || refund?.payment_id, gatewayRefundId: refund?.id };
};
