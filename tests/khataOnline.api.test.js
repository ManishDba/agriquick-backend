// Grahak khate ka baaki online chukaye - asli server + local database, mock gateway.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { DOMAIN, cleanup, startServer, sequelize, Shop, createUserWithRole } from "./helpers.js";
import { KhataEntry, KhataOnlinePayment } from "../src/modules/khata/models/index.js";

let srv;
let api;
let id;
let seq = 0;
const u = {};
const cookies = {};
const hmac = (secret, text) => crypto.createHmac("sha256", secret).update(text).digest("hex");
const as = (cookie) => ({ get: (p) => api(p, { cookie }), post: (p, body = {}) => api(p, { method: "POST", cookie, body }) });
const due = async () => (await u.c.get(`/khata/accounts/${id}`)).data.account.balance.outstanding;
const start = (amount) => u.c.post(`/khata/accounts/${id}/pay-online`, amount === undefined ? {} : { amount });
const webhook = async (event, orderId, payId, rupees, eventId = `evt_${Date.now()}_${++seq}`) => {
  const raw = JSON.stringify({ event, payload: { payment: { entity: { id: payId, order_id: orderId, amount: Math.round(rupees * 100), error_description: "Declined" } } } });
  const res = await fetch(`${srv.base}/payments/webhook/mock`, { method: "POST", headers: { "Content-Type": "application/json", "x-razorpay-signature": hmac("mock_webhook_secret", raw), "x-razorpay-event-id": eventId }, body: raw });
  return { status: res.status, data: await res.json() };
};

before(async () => {
  await cleanup();
  srv = await startServer(5067, { PAYMENT_GATEWAY: "mock" });
  api = srv.api;
  const shop = await Shop.create({ name: "Test Shop KO", slug: "test-shop-ko" });
  await createUserWithRole(`cust${DOMAIN}`, "CUSTOMER", shop.id, { name: "Ramesh", phone: "+919822045191" });
  await createUserWithRole(`cust2${DOMAIN}`, "CUSTOMER", shop.id);
  await createUserWithRole(`admin${DOMAIN}`, "SHOP_ADMIN", shop.id);
  for (const [k, e] of [["c", "cust"], ["c2", "cust2"], ["a", "admin"]]) {
    cookies[k] = (await srv.login(`${e}${DOMAIN}`)).cookie;
    u[k] = as(cookies[k]);
  }
  const res = await u.a.post("/khata/accounts", { name: "Ramesh", phone: "9822045191", openingBalance: 1000 });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  id = res.data.account.id;
});
after(async () => {
  srv?.stop();
  await cleanup();
  await sequelize.close();
});

test("pahunch + rakam: sirf apna khata; baaki se zyada / galat nahi", async () => {
  assert.equal((await api(`/khata/accounts/${id}/pay-online`, { method: "POST", body: {} })).status, 401);
  assert.equal((await u.c2.post(`/khata/accounts/${id}/pay-online`)).data.code, "KHATA_NOT_FOUND");
  assert.equal((await u.a.post(`/khata/accounts/${id}/pay-online`)).status, 403);
  assert.equal((await start(1000.5)).data.code, "PAYMENT_EXCEEDS_DUE");
  for (const bad of [0, -5, 0.5, "abc"]) assert.equal((await start(bad)).data.errors.amount, "AMOUNT_INVALID");
  assert.equal(await KhataOnlinePayment.count({ where: { accountId: id } }), 0);
});

test("kuch hissa: verify par hi jama; galat signature nahi; verify + webhook ek saath -> ek entry", async () => {
  const { payment, checkout } = (await start(400)).data;
  assert.equal(checkout.amount, 40000);
  assert.equal((await start(400)).data.payment.id, payment.id); // dobara click: wahi koshish
  assert.equal(await due(), 1000);
  const body = { paymentId: payment.id, gatewayOrderId: checkout.gatewayOrderId, gatewayPaymentId: "mock_pay_ko1", signature: hmac("mock_key_secret", `${checkout.gatewayOrderId}|mock_pay_ko1`) };
  assert.equal((await u.c.post("/khata/online/verify", { ...body, signature: "x" })).data.code, "PAYMENT_VERIFICATION_FAILED");
  assert.equal((await u.c2.post("/khata/online/verify", body)).status, 404);
  assert.equal(await due(), 1000);
  const [v, w] = await Promise.all([u.c.post("/khata/online/verify", body), webhook("payment.captured", checkout.gatewayOrderId, "mock_pay_ko1", 400)]);
  assert.equal(v.data.payment.status, "SUCCESS", JSON.stringify(v.data));
  assert.equal(w.status, 200, JSON.stringify(w.data));
  assert.equal(await due(), 600);
  const entries = await KhataEntry.findAll({ where: { accountId: id, kind: "payment" } });
  assert.deepEqual(entries.map((e) => [Number(e.amount), e.method, e.transactionId]), [[400, "ONLINE", "mock_pay_ko1"]]);
});

test("webhook: galat rakam nahi; fail ke baad paisa kata -> jama; dobara event nahi", async () => {
  const a = (await start(100)).data;
  await webhook("payment.captured", a.checkout.gatewayOrderId, "mock_pay_ko2", 1);
  assert.equal(await due(), 600);
  const b = (await start(100)).data;
  assert.notEqual(b.payment.id, a.payment.id);
  assert.equal((await u.c.post(`/khata/online/${b.payment.id}/fail`, { reason: "Checkout closed" })).data.payment.status, "FAILED");
  await webhook("payment.captured", b.checkout.gatewayOrderId, "mock_pay_ko3", 100);
  await webhook("payment.captured", b.checkout.gatewayOrderId, "mock_pay_ko3", 100);
  await webhook("payment.failed", b.checkout.gatewayOrderId, "mock_pay_ko3", 100); // SUCCESS kabhi wapas nahi
  assert.equal(await due(), 500);
});

test("poora baaki (test button) -> 0; phir chukane ko kuch nahi; history mein dikhe", async () => {
  const { payment } = (await start()).data;
  assert.equal(payment.amount, 500);
  assert.equal((await u.c.post("/khata/online/mock-complete", { paymentId: payment.id, outcome: "success" })).data.payment.status, "SUCCESS");
  assert.equal(await due(), 0);
  assert.equal((await start()).data.code, "KHATA_NOTHING_DUE");
  assert.equal((await u.c.get("/collections/dues")).data.totals.outstanding.amount, 0);
  const history = await u.a.get("/collections/history");
  assert.equal(history.status, 200, JSON.stringify(history.data));
  assert.ok(JSON.stringify(history.data).includes("mock_pay_ko3"));
  const last = await KhataEntry.findOne({ where: { accountId: id, kind: "payment" } });
  const r = await fetch(`${srv.base}/collections/receipts/khata/${last.id}`, { headers: { cookie: cookies.c } });
  assert.equal(r.headers.get("content-type"), "application/pdf");
});
