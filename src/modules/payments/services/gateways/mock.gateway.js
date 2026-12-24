// Sirf development / tests: asli paisa nahi. Razorpay jaisa hi format (signature, webhook),
// taaki poora flow bina account ke jaancha ja sake. Production mein kabhi chalu nahi.
//   MOCK_GATEWAY_SECRET / MOCK_WEBHOOK_SECRET (.env, warna default)
import crypto from "node:crypto";
import { checkoutSignature, hmacHex, sameSignature, parseEvent } from "./razorpayFormat.js";

const secret = () => process.env.MOCK_GATEWAY_SECRET || "mock_key_secret";
const webhookSecret = () => process.env.MOCK_WEBHOOK_SECRET || "mock_webhook_secret";
const rand = () => crypto.randomBytes(8).toString("hex");

export default {
  name: "mock",
  isConfigured: () => true,
  checkoutOptions: ({ gatewayOrderId, amount }) => ({ gateway: "mock", keyId: "mock", gatewayOrderId, amount: Math.round(amount * 100), currency: "INR" }),
  createOrder: async () => ({ gatewayOrderId: `mock_order_${rand()}` }),
  verifyCheckout: ({ gatewayOrderId, gatewayPaymentId, signature }) => sameSignature(checkoutSignature(secret(), gatewayOrderId, gatewayPaymentId), signature),
  verifyWebhook: (rawBody, headers) => sameSignature(hmacHex(webhookSecret(), rawBody), headers["x-razorpay-signature"]),
  parseEvent,
  // Test: MOCK_REFUND=pending (turant pakka nahi) / fail (gateway mana kare)
  refund: async () => {
    if (process.env.MOCK_REFUND === "fail") throw new Error("Mock refund failed");
    return { gatewayRefundId: `mock_rfnd_${rand()}`, status: process.env.MOCK_REFUND === "pending" ? "PENDING" : "SUCCESS" };
  },
  fetchRefund: async () => ({ status: "SUCCESS" }),
  /** Dev "Pay" button: jaise customer ne gateway par pay kiya (signature ke saath) */
  simulate: (gatewayOrderId) => {
    const gatewayPaymentId = `mock_pay_${rand()}`;
    return { gatewayPaymentId, signature: checkoutSignature(secret(), gatewayOrderId, gatewayPaymentId) };
  },
};
