// Razorpay (REST API, bina SDK). Keys sirf .env mein, kabhi frontend/log mein nahi (key id public hai):
//   PAYMENT_GATEWAY=razorpay  RAZORPAY_KEY_ID=rzp_...  RAZORPAY_KEY_SECRET=...  RAZORPAY_WEBHOOK_SECRET=...
// Webhook URL (Razorpay dashboard): https://<api>/api/payments/razorpay/webhook  (purana: /api/payments/webhook/razorpay)
//   events: payment.captured, payment.authorized, payment.failed, order.paid, refund.processed, refund.failed
import AppError from "../../../../core/AppError.js";
import { checkoutSignature, hmacHex, sameSignature, parseEvent } from "./razorpayFormat.js";

const API = () => (process.env.RAZORPAY_API_BASE || "https://api.razorpay.com/v1").replace(/\/$/, ""); // test mein nakli server
const env = () => ({
  keyId: process.env.RAZORPAY_KEY_ID,
  keySecret: process.env.RAZORPAY_KEY_SECRET,
  webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET,
});

const gatewayError = () => new AppError("Payment gateway is not responding. Please try again.", 502, { code: "GATEWAY_ERROR" });

const call = async (creds, path, body, method = "POST") => {
  const { keyId, keySecret } = creds();
  let res;
  try {
    res = await fetch(`${API()}${path}`, {
      method,
      headers: { "Content-Type": "application/json", Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}` },
      body: method === "GET" ? undefined : JSON.stringify(body),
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

/**
 * Razorpay gateway. creds: () => { keyId, keySecret, webhookSecret } - default .env;
 * shop ka apna account (Super Admin > shop > Payment methods, secret encrypted) bhi isi se.
 */
export const makeRazorpay = (creds = env) => ({
  name: "razorpay",
  isConfigured: () => Boolean(creds().keyId && creds().keySecret),
  checkoutOptions: ({ gatewayOrderId, amount }) => ({ gateway: "razorpay", keyId: creds().keyId, gatewayOrderId, amount: Math.round(amount * 100), currency: "INR" }),
  createOrder: async ({ amount, receipt, notes }) => {
    const data = await call(creds, "/orders", { amount: Math.round(amount * 100), currency: "INR", receipt, notes });
    return { gatewayOrderId: data.id };
  },
  verifyCheckout: ({ gatewayOrderId, gatewayPaymentId, signature }) =>
    sameSignature(checkoutSignature(creds().keySecret, gatewayOrderId, gatewayPaymentId), signature),
  verifyWebhook: (rawBody, headers) => Boolean(creds().webhookSecret) && sameSignature(hmacHex(creds().webhookSecret, rawBody), headers["x-razorpay-signature"]),
  parseEvent,
  refund: async ({ gatewayPaymentId, amount }) => {
    const data = await call(creds, `/payments/${encodeURIComponent(gatewayPaymentId)}/refund`, { amount: Math.round(amount * 100) });
    return { gatewayRefundId: data.id, status: data.status === "processed" ? "SUCCESS" : "PENDING" };
  },
  /** Refund ki abhi ki haalat (webhook na aaya ho to) */
  fetchRefund: async (gatewayRefundId) => {
    const data = await call(creds, `/refunds/${encodeURIComponent(gatewayRefundId)}`, null, "GET");
    return { status: data.status === "processed" ? "SUCCESS" : data.status === "failed" ? "FAILED" : "PENDING" };
  },
  /** Keys sahi? (paisa nahi chalta: sirf payments ki list padho) */
  test: async () => {
    const { keyId, keySecret } = creds();
    const res = await fetch(`${API()}/payments?count=1`, { headers: { Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}` }, signal: AbortSignal.timeout(15000) });
    if (res.status === 401) throw new Error("Razorpay 401: wrong Key ID or Key Secret");
    if (!res.ok) throw new Error(`Razorpay ${res.status}`);
    return { ok: true };
  },
});

export default makeRazorpay();
