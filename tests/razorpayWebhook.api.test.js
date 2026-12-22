// Razorpay webhook (POST /api/payments/razorpay/webhook) - asli server + DB + nakli Razorpay API (Test Mode jaisa, live kabhi nahi).
// Signature (rawBody HMAC SHA256), event id se ek hi baar, authorized != paid, captured / order.paid -> PAID,
// failed -> FAILED, refund.processed -> refund SUCCESS, doosri shop ka secret apni shop tak, webhook itihaas.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import crypto from "node:crypto";
import { DOMAIN, cleanup, startServer, sequelize, Shop, Category, createUserWithRole } from "./helpers.js";
import { Product, ProductVariant } from "../src/modules/products/models/index.js";
import { StockItem } from "../src/modules/inventory/models/index.js";
import { Payment, PaymentWebhookEvent } from "../src/modules/payments/models/index.js";

const RZP_PORT = 5071;
const KEY_ID = "rzp_test_PlatformAbc123";
const KEY_SECRET = "platformKeySecret1234567";
const HOOK_SECRET = "platformWebhookSecret123";
const SHOP_B_HOOK = "shopBWebhookSecret98765";
let srv;
let api;
let login;
let fake;
let shopA;
let shopB;
let variantId;
const u = {};
let seq = 0;
const rid = () => `test-rzpwh-${Date.now()}-${++seq}`;
const evt = () => `TEST_evt_${Date.now()}_${++seq}`;
const as = (cookie) => ({
  get: (p) => api(p, { cookie }),
  post: (p, body) => api(p, { method: "POST", cookie, body }),
  put: (p, body) => api(p, { method: "PUT", cookie, body }),
});
const ADDR = { name: "Ramesh Patil", phone: "9822045190", address: "Gat 12", city: "Wagholi", state: "Maharashtra", pincode: "412207" };

// Nakli Razorpay: orders + refund (refund "pending" -> webhook se pakka)
const startFakeRazorpay = () =>
  new Promise((resolve) => {
    let n = 0;
    const server = http.createServer((req, res) => {
      const reply = (status, body) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(body));
      };
      req.resume();
      req.on("end", () => {
        if (req.method === "POST" && req.url === "/orders") return reply(200, { id: `order_TEST${Date.now()}${++n}` });
        if (req.method === "POST" && /^\/payments\/[^/]+\/refund$/.test(req.url)) return reply(200, { id: `rfnd_TEST${Date.now()}${++n}`, status: "pending" });
        return reply(404, {});
      });
    });
    server.listen(RZP_PORT, () => resolve(server));
  });

/** Webhook bhejo: { secret, eventId, path, signature } */
const hook = async (body, { secret = HOOK_SECRET, eventId = evt(), path = "/payments/razorpay/webhook", signature } = {}) => {
  const raw = JSON.stringify(body);
  const headers = { "content-type": "application/json", "x-razorpay-event-id": eventId };
  const sig = signature === undefined ? crypto.createHmac("sha256", secret).update(raw).digest("hex") : signature;
  if (sig) headers["x-razorpay-signature"] = sig;
  const res = await fetch(`${srv.base}${path}`, { method: "POST", headers, body: raw });
  return { status: res.status, data: await res.json(), eventId };
};
const payEvent = (event, gatewayOrderId, payId, paise, extra = {}) => ({ event, payload: { payment: { entity: { id: payId, order_id: gatewayOrderId, amount: paise, status: event === "payment.authorized" ? "authorized" : "captured", ...extra } } } });

/** Naya online order + Razorpay checkout -> { orderId, paymentId, gatewayOrderId, paise } */
const startOnline = async () => {
  await u.c.post("/cart/items", { variantId, quantity: 1 });
  let res = await u.c.post("/orders", { requestId: rid(), fulfillment: "pickup", billingAddress: ADDR, paymentMethod: "online" });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  const orderId = res.data.order.id;
  res = await u.c.post("/payments/online", { orderId });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.checkout.keyId, KEY_ID); // sirf key id (public) - secret kabhi nahi
  const payment = await Payment.findOne({ where: { gatewayOrderId: res.data.checkout.gatewayOrderId } });
  return { orderId, paymentId: payment.id, gatewayOrderId: res.data.checkout.gatewayOrderId, paise: res.data.checkout.amount };
};
const orderPaymentStatus = async (orderId) => (await u.c.get(`/payments/order/${orderId}`)).data.order.paymentStatus;
const eventRow = (eventId) => PaymentWebhookEvent.findOne({ where: { gateway: "razorpay", eventId } });

before(async () => {
  await cleanup();
  fake = await startFakeRazorpay();
  srv = await startServer(5070, {
    PAYMENT_GATEWAY: "razorpay",
    RAZORPAY_KEY_ID: KEY_ID,
    RAZORPAY_KEY_SECRET: KEY_SECRET,
    RAZORPAY_WEBHOOK_SECRET: HOOK_SECRET,
    RAZORPAY_API_BASE: `http://localhost:${RZP_PORT}`,
    CONFIG_ENCRYPTION_KEY: "test-config-encryption-key-0123456789-abcdef",
    ORDER_DELIVERY_CHARGE: "0",
  });
  ({ api, login } = srv);
  shopA = await Shop.create({ name: "Test Shop Rzp A", slug: "test-shop-rzpwh-a" });
  shopB = await Shop.create({ name: "Test Shop Rzp B", slug: "test-shop-rzpwh-b" });
  const cat = await Category.create({ name: "Test Rzpwh Cat", slug: "test-rzpwh-cat" });
  const p = await Product.create({ name: "Test Rzpwh DAP", slug: "test-rzpwh-dap", categoryId: cat.id, unit: "kg", gstRate: 5, shopId: shopA.id });
  variantId = (await ProductVariant.create({ productId: p.id, shopId: shopA.id, packSize: 50, sku: "TESTRZPWH-50", sellingPrice: 1350 })).id;
  await StockItem.create({ shopId: shopA.id, productId: p.id, variantId, quantity: 100 });
  await createUserWithRole(`rzpwhsuper${DOMAIN}`, "SUPER_ADMIN");
  await createUserWithRole(`rzpwhadmin${DOMAIN}`, "SHOP_ADMIN", shopA.id);
  await createUserWithRole(`rzpwhcust${DOMAIN}`, "CUSTOMER", shopA.id);
  for (const [k, e] of [["s", "rzpwhsuper"], ["a", "rzpwhadmin"], ["c", "rzpwhcust"]]) u[k] = as((await login(`${e}${DOMAIN}`)).cookie);
  // Shop B ka apna Razorpay (alag webhook secret) - shop A ke payments nahi chhoo sakta
  const res = await u.s.put(`/payments/shops/${shopB.id}/settings`, {
    checkoutCod: true,
    checkoutOnline: true,
    counterMethods: ["CASH", "UPI", "UDHAAR"],
    gateway: { provider: "razorpay", keyId: "rzp_test_ShopBxyz12345", keySecret: "shopBKeySecret12345678", webhookSecret: SHOP_B_HOOK },
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
});

after(async () => {
  srv?.stop();
  fake?.close();
  await cleanup();
  await sequelize.close();
});

test("signature: galat / gayab / doosra secret -> 400, kuch save nahi; purana raasta bhi wahi jaanch", async () => {
  const { gatewayOrderId, paise, orderId } = await startOnline();
  const body = payEvent("payment.captured", gatewayOrderId, "pay_TESTbad01", paise);
  for (const opts of [{ secret: "galat-secret" }, { signature: null }, { signature: "abc" }]) {
    const res = await hook(body, opts);
    assert.deepEqual([res.status, res.data.code], [400, "WEBHOOK_SIGNATURE_INVALID"]);
    assert.equal(await eventRow(res.eventId), null); // galat signature ka record bhi nahi
  }
  assert.equal((await hook(body, { secret: "galat", path: "/payments/webhook/razorpay" })).status, 400);
  // signature sahi, body badli (rawBody par jaanch) -> 400
  const raw = JSON.stringify(body);
  const sig = crypto.createHmac("sha256", HOOK_SECRET).update(raw).digest("hex");
  const tampered = await fetch(`${srv.base}/payments/razorpay/webhook`, { method: "POST", headers: { "content-type": "application/json", "x-razorpay-signature": sig }, body: raw.replace(String(paise), "1") });
  assert.equal(tampered.status, 400);
  assert.notEqual(await orderPaymentStatus(orderId), "PAID");
});

test("authorized -> PAID nahi (sirf pay_ id); captured -> PAID; wahi event id dobara -> duplicate; order.paid -> koi naya record nahi", async () => {
  const { orderId, paymentId, gatewayOrderId, paise } = await startOnline();
  let res = await hook(payEvent("payment.authorized", gatewayOrderId, "pay_TESTok01", paise));
  assert.equal(res.status, 200, JSON.stringify(res.data));
  let pay = await Payment.findByPk(paymentId);
  assert.deepEqual([pay.status, pay.transactionId], ["PENDING", "pay_TESTok01"]);
  assert.notEqual(await orderPaymentStatus(orderId), "PAID");
  assert.equal((await eventRow(res.eventId)).status, "PROCESSED");

  const capturedId = evt();
  res = await hook(payEvent("payment.captured", gatewayOrderId, "pay_TESTok01", paise), { eventId: capturedId });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal((await eventRow(res.eventId)).status, "PROCESSED");
  assert.equal(await orderPaymentStatus(orderId), "PAID");
  const row = await eventRow(capturedId);
  assert.deepEqual([row.eventType, row.gatewayPaymentId, row.paymentId, row.attempts, row.shopId], ["payment.captured", "pay_TESTok01", paymentId, 1, null]);

  // Razorpay retry (wahi event id): kuch nahi badalta
  res = await hook(payEvent("payment.captured", gatewayOrderId, "pay_TESTok01", paise), { eventId: capturedId });
  assert.deepEqual([res.status, res.data.duplicate], [200, true]);
  assert.equal((await eventRow(capturedId)).attempts, 1);
  // order.paid (alag event, wahi payment) + der se aaya authorized: SUCCESS waisa hi, naya payment record nahi
  assert.equal((await hook(payEvent("order.paid", gatewayOrderId, "pay_TESTok01", paise))).status, 200);
  assert.equal((await hook(payEvent("payment.authorized", gatewayOrderId, "pay_TESTok01", paise))).status, 200);
  const all = await Payment.findAll({ where: { orderId, type: "payment" } });
  assert.deepEqual(all.map((p) => p.status), ["SUCCESS"]);
  assert.equal(await orderPaymentStatus(orderId), "PAID");
});

test("captured par rakam alag -> PAID nahi (FAILED); payment.failed -> FAILED (order PAID nahi)", async () => {
  let o = await startOnline();
  await hook(payEvent("payment.captured", o.gatewayOrderId, "pay_TESTamt01", 100));
  assert.equal((await Payment.findByPk(o.paymentId)).status, "FAILED");
  assert.notEqual(await orderPaymentStatus(o.orderId), "PAID");

  o = await startOnline();
  const res = await hook(payEvent("payment.failed", o.gatewayOrderId, "pay_TESTfail01", o.paise, { error_description: "Card declined" }));
  assert.equal(res.status, 200);
  const failed = await Payment.findByPk(o.paymentId);
  assert.deepEqual([failed.status, failed.failureReason], ["FAILED", "Card declined"]);
  assert.notEqual(await orderPaymentStatus(o.orderId), "PAID");
});

test("refund: gateway 'pending' -> refund.processed webhook -> SUCCESS; dobara (wahi id) duplicate", async () => {
  const o = await startOnline();
  await hook(payEvent("payment.captured", o.gatewayOrderId, "pay_TESTrf01", o.paise));
  let res = await u.a.post(`/payments/${o.paymentId}/refund`, { amount: 200, reason: "Ek bori kam" });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  assert.equal(res.data.payment.status, "PENDING");
  const refundId = res.data.payment.id;
  const rfnd = res.data.payment.transactionId;
  const body = { event: "refund.processed", payload: { refund: { entity: { id: rfnd, payment_id: "pay_TESTrf01", amount: 20000 } }, payment: { entity: { id: "pay_TESTrf01", order_id: o.gatewayOrderId } } } };
  const eventId = evt();
  res = await hook(body, { eventId });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal((await eventRow(res.eventId)).status, "PROCESSED");
  assert.equal((await Payment.findByPk(refundId)).status, "SUCCESS");
  assert.equal((await eventRow(eventId)).paymentId, refundId);
  assert.equal((await hook(body, { eventId })).data.duplicate, true);

  // webhook itihaas: shop admin dekhe, grahak nahi
  const hist = await u.a.get(`/payments/${o.paymentId}/webhook-events`);
  assert.equal(hist.status, 200, JSON.stringify(hist.data));
  assert.ok(hist.data.events.some((e) => e.eventType === "payment.captured" && e.status === "PROCESSED"));
  assert.ok(!JSON.stringify(hist.data).includes(HOOK_SECRET));
  assert.equal((await u.c.get(`/payments/${o.paymentId}/webhook-events`)).status, 403);
});

test("shop B ke secret se shop A ka payment -> IGNORED (shop_mismatch), PAID nahi; anjaana event -> IGNORED 200", async () => {
  const o = await startOnline();
  const res = await hook(payEvent("payment.captured", o.gatewayOrderId, "pay_TESTmix01", o.paise), { secret: SHOP_B_HOOK });
  assert.equal(res.status, 200);
  assert.equal((await eventRow(res.eventId)).status, "IGNORED");
  const row = await eventRow(res.eventId);
  assert.deepEqual([row.result, row.shopId], ["shop_mismatch", shopB.id]);
  assert.equal((await Payment.findByPk(o.paymentId)).status, "PENDING");
  assert.notEqual(await orderPaymentStatus(o.orderId), "PAID");

  const unknown = await hook({ event: "payment.dispute.created", payload: {} });
  assert.equal(unknown.status, 200);
  assert.equal((await eventRow(unknown.eventId)).status, "IGNORED");
  assert.equal((await eventRow(unknown.eventId)).result, "unsupported_event");
  const missing = await hook(payEvent("payment.captured", "order_TESTnope", "pay_TESTnope", 100));
  assert.equal((await eventRow(missing.eventId)).result, "record_not_found");
});
