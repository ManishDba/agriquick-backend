// Payment Management (/api/payments) - asli server + asli database, mock gateway (Razorpay jaisa format).
// Poora/aadha payment, kai payments, order status, duplicate se bachav, online (verify + webhook),
// fail, duplicate callbacks, refund (haath se + gateway), receipt PDF, list + jod, pahunch.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { DOMAIN, cleanup, startServer, sequelize, Shop, Category, createUserWithRole } from "./helpers.js";
import { Product, ProductVariant } from "../src/modules/products/models/index.js";
import { StockItem } from "../src/modules/inventory/models/index.js";
import { Payment } from "../src/modules/payments/models/index.js";

let srv;
let api;
let login;
let shopA;
let shopB;
let variantId;
const u = {};
const ids = {};
let seq = 0;

const as = (cookie) => ({
  cookie,
  get: (path) => api(path, { cookie }),
  post: (path, body) => api(path, { method: "POST", cookie, body }),
});
const hmac = (secret, data) => crypto.createHmac("sha256", secret).update(data).digest("hex");
const rid = () => `test-pay-${Date.now()}-${++seq}`;

/** Cart -> order (300 x qty, GST shamil) */
const order = async (who, qty) => {
  await who.post("/cart/items", { variantId, quantity: qty });
  const res = await who.post("/orders", { requestId: rid(), fulfillment: "pickup", billingAddress: { name: "Ramesh", phone: "9822045190", address: "Wagholi", city: "Wagholi", state: "Maharashtra", pincode: "412207" } });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return res.data.order;
};
const orderState = async (id) => {
  const o = (await u.a.get(`/orders/${id}`)).data.order;
  return [o.paymentStatus, o.amountPaid, o.amountDue];
};
/** Gateway webhook: rawBody par HMAC (mock secret) */
const webhook = async (body, { secret = "mock_webhook_secret", gateway = "mock" } = {}) => {
  const raw = JSON.stringify(body);
  const res = await fetch(`${srv.base}/payments/webhook/${gateway}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-razorpay-signature": hmac(secret, raw), "x-razorpay-event-id": `TEST_evt_${crypto.randomUUID()}` },
    body: raw,
  });
  return { status: res.status, data: await res.json() };
};
const captured = (gatewayOrderId, gatewayPaymentId, amountRs) => ({
  event: "payment.captured",
  payload: { payment: { entity: { id: gatewayPaymentId, order_id: gatewayOrderId, amount: Math.round(amountRs * 100), status: "captured" } } },
});

before(async () => {
  await cleanup();
  srv = await startServer(5081, { PAYMENT_GATEWAY: "mock", ORDER_DELIVERY_CHARGE: "0" });
  ({ api, login } = srv);
  shopA = await Shop.create({ name: "Test Shop Pay A", slug: "test-shop-pay-a", state: "Maharashtra", city: "Pune", address: "Market Yard", gstNumber: "27TESTD1234T1Z5" });
  shopB = await Shop.create({ name: "Test Shop Pay B", slug: "test-shop-pay-b" });
  const cat = await Category.create({ name: "Test Pay Cat", slug: "test-pay-cat" });
  const p = await Product.create({ name: "Test Pay Urea", slug: "test-pay-urea", categoryId: cat.id, unit: "kg", gstRate: 5, taxInclusive: true, shopId: shopA.id });
  variantId = (await ProductVariant.create({ productId: p.id, shopId: shopA.id, packSize: 45, sku: "TESTPAY-45", sellingPrice: 300 })).id;
  await StockItem.create({ shopId: shopA.id, productId: p.id, variantId, quantity: 500 });

  await createUserWithRole(`cust${DOMAIN}`, "CUSTOMER", shopA.id, { name: "Ramesh" });
  await createUserWithRole(`cust2${DOMAIN}`, "CUSTOMER", shopA.id);
  await createUserWithRole(`admin${DOMAIN}`, "SHOP_ADMIN", shopA.id);
  await createUserWithRole(`adminb${DOMAIN}`, "SHOP_ADMIN", shopB.id);
  await createUserWithRole(`dp${DOMAIN}`, "DELIVERY_PARTNER", shopA.id);
  await createUserWithRole(`super${DOMAIN}`, "SUPER_ADMIN");
  for (const [k, email] of [["c", "cust"], ["c2", "cust2"], ["a", "admin"], ["b", "adminb"], ["dp", "dp"], ["s", "super"]]) {
    u[k] = as((await login(`${email}${DOMAIN}`)).cookie);
  }
});

after(async () => {
  srv?.stop();
  await cleanup();
  await sequelize.close();
});

test("pahunch + config: bina login 401; delivery 403; customer payment darj / refund nahi kar sakta", async () => {
  assert.equal((await api("/payments")).status, 401);
  assert.equal((await u.dp.get("/payments")).status, 403);
  assert.equal((await u.c.post("/payments", { orderId: 1, method: "CASH", amount: 1 })).status, 403);
  assert.equal((await u.c.post("/payments/1/refund", { amount: 1 })).status, 403);
  // Shop ki settings na hon to pehle jaisa: COD + online (.env mock) + saare counter tareeke, UPI nahi
  assert.deepEqual((await u.c.get("/payments/config")).data.config, { cod: true, codAdvance: null, online: { enabled: true, gateway: "mock" }, upi: null, counterMethods: ["CASH", "UPI", "CARD", "BANK_TRANSFER", "UDHAAR"] });
});

test("haath se payment: validation (card number kabhi nahi), aadha -> PARTIALLY_PAID, baaki -> PAID", async () => {
  const o = await order(u.c, 4); // 1200
  ids.manual = o.id;
  let res = await u.a.post("/payments", { orderId: o.id, method: "UPI", amount: "0" });
  assert.equal(res.status, 400);
  assert.deepEqual(res.data.errors, { amount: "AMOUNT_INVALID", transactionId: "TRANSACTION_ID_REQUIRED" });
  res = await u.a.post("/payments", { orderId: o.id, method: "CARD", amount: 100, transactionId: "4111 1111 1111 1111" });
  assert.equal(res.data.errors.transactionId, "CARD_NUMBER_NOT_ALLOWED");
  assert.equal((await u.a.post("/payments", { orderId: o.id, method: "ONLINE", amount: 100 })).data.errors.method, "METHOD_ONLINE_ONLY_GATEWAY");
  assert.equal((await u.a.post("/payments", { orderId: o.id, method: "CASH", amount: 100, paymentDate: "2999-01-01" })).data.errors.paymentDate, "DATE_INVALID");
  assert.equal((await u.b.post("/payments", { orderId: o.id, method: "CASH", amount: 100 })).data.code, "ORDER_NOT_FOUND");

  res = await u.a.post("/payments", { orderId: o.id, method: "CASH", amount: "500", note: "Counter par" });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  assert.match(res.data.payment.number, /^PAY-\d{5,}$/);
  assert.equal(res.data.payment.status, "SUCCESS");
  ids.cash = res.data.payment.id;
  assert.deepEqual(await orderState(o.id), ["PARTIALLY_PAID", 500, 700]);

  res = await u.a.post("/payments", { orderId: o.id, method: "UPI", amount: 800, transactionId: "UPI123456789" });
  assert.equal(res.data.code, "PAYMENT_EXCEEDS_DUE");
  assert.deepEqual(res.data.params, { due: 700 });
  assert.equal(res.data.errors.amount, "PAYMENT_EXCEEDS_DUE");

  const body = { orderId: o.id, method: "UPI", amount: 700, transactionId: "UPI123456789", requestId: rid() };
  res = await u.a.post("/payments", body);
  assert.equal(res.status, 201);
  ids.upi = res.data.payment.id;
  assert.deepEqual(await orderState(o.id), ["PAID", 1200, 0]);
  const again = await u.a.post("/payments", body); // wahi form dobara
  assert.equal(again.status, 200);
  assert.equal(again.data.duplicate, true);
  assert.equal(again.data.payment.id, ids.upi);
  assert.equal(await Payment.count({ where: { orderId: o.id } }), 2);
  assert.equal((await u.a.post("/payments", { orderId: o.id, method: "CASH", amount: 1 })).data.code, "PAYMENT_EXCEEDS_DUE");

  // Doosre order par wahi UPI ref -> duplicate
  const o2 = await order(u.c, 1);
  assert.equal((await u.a.post("/payments", { orderId: o2.id, method: "UPI", amount: 100, transactionId: "UPI123456789" })).data.code, "DUPLICATE_TRANSACTION");
  // Paisa aa chuka order cancel nahi (pehle refund)
  assert.equal((await u.a.post(`/orders/${o.id}/status`, { status: "CANCELLED" })).data.code, "ORDER_PAID");
  const view = (await u.a.get(`/payments/order/${o.id}`)).data;
  assert.deepEqual(view.payments.map((p) => [p.method, p.amount]), [["CASH", 500], ["UPI", 700]]);
  assert.deepEqual(view.actions, { record: false, refund: true, payOnline: false });
});

test("ek saath do payment (har ek poora baaki): ek hi jaata hai (order lock)", async () => {
  const o = await order(u.c2, 2); // 600
  const results = await Promise.all([1, 2].map(() => u.a.post("/payments", { orderId: o.id, method: "CASH", amount: 600, requestId: rid() })));
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
  assert.deepEqual(await orderState(o.id), ["PAID", 600, 0]);
});

test("refund (haath se): aadha, zyada nahi, poora -> REFUNDED -> ab cancel ho sakta hai", async () => {
  const body = { amount: 200, reason: "Ek bori kharab", requestId: rid() };
  let res = await u.a.post(`/payments/${ids.cash}/refund`, body);
  assert.equal(res.status, 201, JSON.stringify(res.data));
  assert.match(res.data.payment.number, /^RFD-\d{5,}$/);
  assert.equal(res.data.payment.type, "refund");
  assert.equal(res.data.payment.refundOf.id, ids.cash);
  assert.equal((await u.a.post(`/payments/${ids.cash}/refund`, body)).data.duplicate, true);
  assert.deepEqual(await orderState(ids.manual), ["PARTIALLY_PAID", 1000, 200]);

  res = await u.a.post(`/payments/${ids.cash}/refund`, { amount: 400 });
  assert.equal(res.data.code, "REFUND_EXCEEDS_PAYMENT");
  assert.deepEqual(res.data.params, { available: 300 });
  assert.equal((await u.a.post("/payments/999999/refund", { amount: 1 })).status, 404);
  assert.equal((await u.b.post(`/payments/${ids.cash}/refund`, { amount: 1 })).status, 404);

  await u.a.post(`/payments/${ids.cash}/refund`, { amount: 300 });
  await u.a.post(`/payments/${ids.upi}/refund`, { amount: 700 });
  assert.deepEqual(await orderState(ids.manual), ["REFUNDED", 0, 1200]);
  const detail = (await u.a.get(`/payments/${ids.cash}`)).data.payment;
  assert.deepEqual([detail.refundedAmount, detail.refundable], [500, 0]);
  assert.equal((await u.a.post(`/orders/${ids.manual}/status`, { status: "CANCELLED" })).data.order.status, "CANCELLED");
  assert.equal((await u.a.post("/payments", { orderId: ids.manual, method: "CASH", amount: 1 })).data.code, "ORDER_CANCELLED");
});

test("online: shuru (dobara click = wahi), galat signature, sahi verify -> PAID, duplicate verify + webhook se kuch nahi badla", async () => {
  const o = await order(u.c, 2); // 600
  ids.online = o.id;
  assert.equal((await u.c2.post("/payments/online", { orderId: o.id })).data.code, "ORDER_NOT_FOUND");
  let res = await u.c.post("/payments/online", { orderId: o.id });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const { payment, checkout } = res.data;
  assert.equal(payment.status, "PENDING");
  assert.equal(payment.method, "ONLINE");
  assert.equal(checkout.gateway, "mock");
  assert.equal(checkout.amount, 60000); // paise
  assert.match(checkout.gatewayOrderId, /^mock_order_/);
  assert.equal(checkout.prefill.name, "Ramesh");
  const again = (await u.c.post("/payments/online", { orderId: o.id })).data;
  assert.equal(again.payment.id, payment.id);
  assert.equal(again.checkout.gatewayOrderId, checkout.gatewayOrderId);

  const gp = "mock_pay_test001";
  const verify = { paymentId: payment.id, gatewayOrderId: checkout.gatewayOrderId, gatewayPaymentId: gp, signature: hmac("mock_key_secret", `${checkout.gatewayOrderId}|${gp}`) };
  assert.equal((await u.c.post("/payments/online/verify", { ...verify, signature: "x".repeat(64) })).data.code, "PAYMENT_VERIFICATION_FAILED");
  assert.equal((await u.c.post("/payments/online/verify", { ...verify, gatewayPaymentId: "mock_pay_other" })).data.code, "PAYMENT_VERIFICATION_FAILED");
  assert.deepEqual(await orderState(o.id), ["PENDING", 0, 600]);

  res = await u.c.post("/payments/online/verify", verify);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.payment.status, "SUCCESS");
  assert.equal(res.data.payment.transactionId, gp);
  assert.deepEqual(await orderState(o.id), ["PAID", 600, 0]);
  // Duplicate: browser dobara + gateway webhook (do baar)
  assert.equal((await u.c.post("/payments/online/verify", verify)).data.payment.status, "SUCCESS");
  assert.equal((await webhook(captured(checkout.gatewayOrderId, gp, 600))).status, 200);
  assert.equal((await webhook(captured(checkout.gatewayOrderId, gp, 600))).status, 200);
  assert.equal(await Payment.count({ where: { orderId: o.id } }), 1);
  assert.deepEqual(await orderState(o.id), ["PAID", 600, 0]);
  assert.equal((await u.c.post("/payments/online", { orderId: o.id })).data.code, "NOTHING_DUE");
  ids.onlinePayment = payment.id;
});

test("online fail: customer ne band kiya -> FAILED; baad mein gateway ne capture kiya (webhook) -> PAID", async () => {
  const o = await order(u.c, 1); // 300
  const { payment, checkout } = (await u.c.post("/payments/online", { orderId: o.id })).data;
  let res = await u.c.post(`/payments/${payment.id}/fail`, { reason: "Checkout band kiya" });
  assert.equal(res.data.payment.status, "FAILED");
  assert.deepEqual(await orderState(o.id), ["FAILED", 0, 300]);
  res = await webhook(captured(checkout.gatewayOrderId, "mock_pay_late01", 300));
  assert.deepEqual(res.data, { success: true, received: true, event: "payment.success" });
  assert.deepEqual(await orderState(o.id), ["PAID", 300, 0]);
  assert.equal((await u.c.post(`/payments/${payment.id}/fail`, {})).data.payment.status, "SUCCESS"); // SUCCESS wapas nahi
});

test("webhook: galat signature 400, galat gateway 404, anjaana event / record 200; payment.failed (dobara bhi) -> naya prayas naya record", async () => {
  assert.equal((await webhook(captured("x", "y", 1), { secret: "wrong" })).data.code, "WEBHOOK_SIGNATURE_INVALID");
  assert.equal((await webhook(captured("x", "y", 1), { gateway: "paypal" })).status, 404); // anjaana gateway (razorpay: local DB mein kisi shop ka ho sakta hai)
  assert.equal((await webhook({ event: "payment.authorized", payload: {} })).data.event, "ignored");
  assert.equal((await webhook(captured("mock_order_unknown", "mock_pay_unknown", 5))).status, 200);

  const o = await order(u.c2, 1);
  const first = (await u.c2.post("/payments/online", { orderId: o.id })).data;
  const failed = { event: "payment.failed", payload: { payment: { entity: { id: "mock_pay_f1", order_id: first.checkout.gatewayOrderId, amount: 30000, error_description: "Insufficient balance" } } } };
  await webhook(failed);
  await webhook(failed);
  const p = (await u.c2.get(`/payments/${first.payment.id}`)).data.payment;
  assert.deepEqual([p.status, p.failureReason], ["FAILED", "Insufficient balance"]);
  assert.deepEqual(await orderState(o.id), ["FAILED", 0, 300]);
  const retry = (await u.c2.post("/payments/online", { orderId: o.id })).data;
  assert.notEqual(retry.payment.id, first.payment.id);
  assert.notEqual(retry.checkout.gatewayOrderId, first.checkout.gatewayOrderId);
  // Galat rakam ka capture -> FAILED (paisa nahi maana)
  await webhook(captured(retry.checkout.gatewayOrderId, "mock_pay_wrongamt", 1));
  assert.equal((await u.c2.get(`/payments/${retry.payment.id}`)).data.payment.failureReason, "Amount did not match");
  // Dev "Pay" button (mock)
  const third = (await u.c2.post("/payments/online", { orderId: o.id })).data;
  const res = await u.c2.post("/payments/online/mock-complete", { paymentId: third.payment.id, outcome: "success" });
  assert.equal(res.data.payment.status, "SUCCESS");
  assert.deepEqual(await orderState(o.id), ["PAID", 300, 0]);
});

test("online refund gateway se (rfnd id), refund webhook dobara aaye to kuch nahi", async () => {
  const res = await u.a.post(`/payments/${ids.onlinePayment}/refund`, { amount: 100, reason: "Ek bori kam di" });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  assert.equal(res.data.payment.status, "SUCCESS");
  assert.match(res.data.payment.transactionId, /^mock_rfnd_/);
  assert.deepEqual(await orderState(ids.online), ["PARTIALLY_PAID", 500, 100]);
  const processed = { event: "refund.processed", payload: { refund: { entity: { id: res.data.payment.transactionId, payment_id: "mock_pay_test001", amount: 10000 } } } };
  assert.equal((await webhook(processed)).status, 200);
  assert.deepEqual(await orderState(ids.online), ["PARTIALLY_PAID", 500, 100]);
  ids.refund = res.data.payment.id;
});

test("receipt PDF: payment + refund; fail ka nahi; doosre ka nahi", async () => {
  const pdf = async (cookie, id) => {
    const res = await fetch(`${srv.base}/payments/${id}/receipt`, { headers: { cookie } });
    return { status: res.status, type: res.headers.get("content-type"), buf: Buffer.from(await res.arrayBuffer()) };
  };
  let res = await pdf(u.c.cookie, ids.onlinePayment);
  assert.equal(res.status, 200);
  assert.equal(res.type, "application/pdf");
  assert.equal(res.buf.subarray(0, 5).toString(), "%PDF-");
  assert.ok(res.buf.toString("latin1").includes("(Payment receipt PAY-"));
  res = await pdf(u.a.cookie, ids.refund);
  assert.ok(res.buf.toString("latin1").includes("(Refund receipt RFD-"));
  assert.equal((await pdf(u.c2.cookie, ids.onlinePayment)).status, 404);
  const failed = await Payment.findOne({ where: { status: "FAILED", customerId: (await u.c2.get("/auth/me")).data.user.id } });
  assert.equal(JSON.parse((await pdf(u.c2.cookie, failed.id)).buf.toString()).code, "RECEIPT_NOT_AVAILABLE");
});

test("list + jod: shop admin sab, customer apne, filters, platform shop filter", async () => {
  let res = await u.a.get("/payments?limit=100");
  assert.equal(res.status, 200);
  const s = res.data.summary;
  // Payments: cash 500, upi 700, cash 600 (c2), online 600 + 300 + 300 = 3000; refunds 200+300+700+100 = 1300
  assert.equal(s.collected.amount, 3000);
  assert.deepEqual([s.byMethod.CASH, s.byMethod.UPI, s.byMethod.ONLINE], [1100, 700, 1200]);
  assert.equal(s.refunded.amount, 1300);
  assert.equal(s.net, 1700);
  assert.equal(s.failed.count, 2); // c2: webhook fail + galat rakam
  assert.ok(s.outstanding.amount >= 300); // khula order (o2: 300)
  assert.equal((await u.a.get("/payments?type=payment&method=UPI")).data.payments.length, 1);
  assert.equal((await u.a.get("/payments?type=refund")).data.pagination.total, 4);
  assert.equal((await u.a.get("/payments?search=UPI123456789")).data.payments[0].id, ids.upi);
  assert.equal((await u.a.get("/payments?method=CHEQUE")).data.errors.method, "PAYMENT_METHOD_INVALID");
  assert.equal((await u.b.get("/payments")).data.pagination.total, 0);
  assert.equal((await u.s.get(`/payments?shopId=${shopA.id}`)).data.pagination.total, res.data.pagination.total);

  const mine = (await u.c2.get("/payments?limit=100")).data;
  assert.ok(mine.payments.every((p) => p.customer.id === mine.payments[0].customer.id));
  assert.ok(mine.pagination.total < res.data.pagination.total);
  // Card ka kuch bhi kabhi save nahi
  assert.ok(!Object.keys(Payment.getAttributes()).some((k) => /card|cvv|pin/i.test(k)));
});
