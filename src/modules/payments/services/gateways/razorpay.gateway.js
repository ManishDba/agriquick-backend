// Razorpay (REST API, bina SDK). Keys sirf .env mein, kabhi frontend/log mein nahi (key id public hai):
//   PAYMENT_GATEWAY=razorpay  RAZORPAY_KEY_ID=rzp_...  RAZORPAY_KEY_SECRET=...  RAZORPAY_WEBHOOK_SECRET=...
// Webhook URL (Razorpay dashboard): https://<api>/api/payments/webhook/razorpay
//   events: payment.captured, payment.failed, refund.processed, refund.failed
import AppError from "../../../../core/AppError.js";
import { checkoutSignature, hmacHex, sameSignature, parseEvent } from "./razorpayFormat.js";

const API = "https://api.razorpay.com/v1";
const env = () => ({
  keyId: process.env.RAZORPAY_KEY_ID,
  keySecret: process.env.RAZORPAY_KEY_SECRET,
  webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET,
});

const gatewayError = () => new AppError("Payment gateway is not responding. Please try again.", 502, { code: "GATEWAY_ERROR" });

const call = async (path, body) => {
  const { keyId, keySecret } = env();
  let res;
  try {
    res = await fetch(`${API}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw gatewayError();
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error(`[payments] razorpay ${path} -> ${res.status} ${data?.error?.code || ""}`); // secret nahi, sirf code
    throw gatewayError();
  }
  return data;
};

export default {
  name: "razorpay",
  isConfigured: () => Boolean(env().keyId && env().keySecret),
  checkoutOptions: ({ gatewayOrderId, amount }) => ({ gateway: "razorpay", keyId: env().keyId, gatewayOrderId, amount: Math.round(amount * 100), currency: "INR" }),
  createOrder: async ({ amount, receipt, notes }) => {
    const data = await call("/orders", { amount: Math.round(amount * 100), currency: "INR", receipt, notes });
    return { gatewayOrderId: data.id };
  },
  verifyCheckout: ({ gatewayOrderId, gatewayPaymentId, signature }) =>
    sameSignature(checkoutSignature(env().keySecret, gatewayOrderId, gatewayPaymentId), signature),
  verifyWebhook: (rawBody, headers) => Boolean(env().webhookSecret) && sameSignature(hmacHex(env().webhookSecret, rawBody), headers["x-razorpay-signature"]),
  parseEvent,
  refund: async ({ gatewayPaymentId, amount }) => {
    const data = await call(`/payments/${encodeURIComponent(gatewayPaymentId)}/refund`, { amount: Math.round(amount * 100) });
    return { gatewayRefundId: data.id, status: data.status === "processed" ? "SUCCESS" : "PENDING" };
  },
};
