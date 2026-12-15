// Super Admin: shop ke bhugtan ke tareeke (/api/payments/shops/:shopId/settings) - asli server + DB + nakli Razorpay.
// Sirf SUPER_ADMIN; counter tareeke band -> darj nahi; checkout COD band -> order nahi; shop ka apna Razorpay
// (secret encrypted, jawab / DB mein plain nahi) se online bhugtan + webhook; galat key ka test.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import crypto from "node:crypto";
import { DOMAIN, cleanup, startServer, sequelize, Shop, Category, createUserWithRole } from "./helpers.js";
import { Product, ProductVariant } from "../src/modules/products/models/index.js";
import { StockItem } from "../src/modules/inventory/models/index.js";
import { ShopPaymentSetting } from "../src/modules/payments/models/index.js";

const RZP_PORT = 5054;
const KEY_ID = "rzp_test_ShopAbc12345";
const KEY_SECRET = "shopKeySecret1234567890";
const HOOK_SECRET = "shopWebhookSecret12345";
let srv;
let api;
let login;
let fake;
let shopA;
let variantId;
const u = {};
let seq = 0;
const rid = () => `test-spay-${Date.now()}-${++seq}`;
const as = (cookie) => ({
  get: (p) => api(p, { cookie }),
  post: (p, body) => api(p, { method: "POST", cookie, body }),
  put: (p, body) => api(p, { method: "PUT", cookie, body }),
  patch: (p, body) => api(p, { method: "PATCH", cookie, body }),
  del: (p) => api(p, { method: "DELETE", cookie }),
});
const ADDR = { name: "Ramesh Patil", phone: "9822045190", address: "Gat 12", city: "Wagholi", state: "Maharashtra", pincode: "412207" };

const startFakeRazorpay = () =>
  new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const auth = Buffer.from(String(req.headers.authorization || "").replace("Basic ", ""), "base64").toString();
      const reply = (status, body) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(body));
      };
      req.resume();
      req.on("end", () => {
        if (auth !== `${KEY_ID}:${KEY_SECRET}`) return reply(401, { error: { code: "BAD_REQUEST_ERROR" } });
        if (req.method === "GET" && req.url.startsWith("/payments")) return reply(200, { items: [] });
        if (req.method === "POST" && req.url === "/orders") return reply(200, { id: `order_${Date.now()}` });
        return reply(404, {});
      });
    });
    server.listen(RZP_PORT, () => resolve(server));
  });

before(async () => {
  await cleanup();
  fake = await startFakeRazorpay();
  srv = await startServer(5053, { CONFIG_ENCRYPTION_KEY: "test-config-encryption-key-0123456789-abcdef", RAZORPAY_API_BASE: `http://localhost:${RZP_PORT}`, PAYMENT_GATEWAY: "off" });
  ({ api, login } = srv);
  shopA = await Shop.create({ name: "Test Shop Spay A", slug: "test-shop-spay-a" });
  const cat = await Category.create({ name: "Test Spay Cat", slug: "test-spay-cat" });
  const p = await Product.create({ name: "Test Spay Urea", slug: "test-spay-urea", categoryId: cat.id, unit: "kg", gstRate: 5, shopId: shopA.id });
  variantId = (await ProductVariant.create({ productId: p.id, shopId: shopA.id, packSize: 45, sku: "TESTSPAY-45", sellingPrice: 300 })).id;
  await StockItem.create({ shopId: shopA.id, productId: p.id, variantId, quantity: 50 });
  await createUserWithRole(`spaysuper${DOMAIN}`, "SUPER_ADMIN");
  await createUserWithRole(`spayadmin${DOMAIN}`, "SHOP_ADMIN", shopA.id);
  const shopB = await Shop.create({ name: "Test Shop Spay B", slug: "test-shop-spay-b" });
  await createUserWithRole(`spayadminb${DOMAIN}`, "SHOP_ADMIN", shopB.id);
  await createUserWithRole(`spaycust${DOMAIN}`, "CUSTOMER", shopA.id);
  for (const [k, e] of [["s", "spaysuper"], ["a", "spayadmin"], ["b", "spayadminb"], ["c", "spaycust"]]) u[k] = as((await login(`${e}${DOMAIN}`)).cookie);
});

after(async () => {
  srv?.stop();
  fake?.close();
  await cleanup();
  await sequelize.close();
});

const settingsPath = () => `/payments/shops/${shopA.id}/settings`;
const base = (extra = {}) => ({ checkoutCod: true, checkoutOnline: true, counterMethods: ["CASH", "UPI", "CARD", "BANK_TRANSFER", "UDHAAR"], gateway: { provider: "inherit" }, ...extra });
const placeOrder = async (paymentMethod) => {
  await u.c.post("/cart/items", { variantId, quantity: 1 });
  return u.c.post("/orders", { requestId: rid(), fulfillment: "pickup", billingAddress: ADDR, paymentMethod });
};

test("pahunch: Super Admin + shop admin apni shop (doosri nahi, grahak nahi); shuru mein sab chalu; online band (.env off)", async () => {
  assert.equal((await u.a.get(settingsPath())).status, 200); // shop admin: apni shop
  assert.equal((await u.b.get(settingsPath())).data.code, "PERMISSION_DENIED"); // doosri shop ka admin
  assert.equal((await u.c.put(settingsPath(), base())).status, 403);
  const res = await u.s.get(settingsPath());
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.deepEqual([res.data.settings.saved, res.data.settings.checkoutCod, res.data.settings.counterMethods.length, res.data.effective.online.enabled], [false, true, 5, false]);
});

test("jaanch: checkout ka koi tareeka nahi, galat UPI, Razorpay bina key", async () => {
  let res = await u.s.put(settingsPath(), base({ checkoutCod: false, checkoutOnline: false, upiId: "galat upi" }));
  assert.equal(res.data.errors.checkoutCod, "CHECKOUT_METHOD_REQUIRED");
  assert.equal(res.data.errors.upiId, "UPI_ID_INVALID");
  res = await u.s.put(settingsPath(), base({ counterMethods: [] }));
  assert.equal(res.data.errors.counterMethods, "COUNTER_METHOD_REQUIRED");
  res = await u.s.put(settingsPath(), base({ gateway: { provider: "razorpay", keyId: "abc" } }));
  assert.deepEqual(res.data.errors, { "gateway.keyId": "FIELD_INVALID", "gateway.keySecret": "FIELD_REQUIRED" });
});

test("counter: sirf CASH + UPI chalu -> CARD / UDHAAR darj nahi; COD band -> order nahi; UPI grahak ko dikhe", async () => {
  let res = await u.s.put(settingsPath(), base({ checkoutCod: false, counterMethods: ["CASH", "UPI"], upiId: "balaji@okaxis", upiName: "Bala Ji Kendra" }));
  assert.equal(res.status, 200, JSON.stringify(res.data));
  // COD band, online (.env off) bhi nahi -> order nahi
  res = await placeOrder("cod");
  assert.deepEqual([res.status, res.data.code], [409, "PAYMENT_METHOD_DISABLED"]);
  const cfg = await u.c.get(`/payments/config?shopId=${shopA.id}`);
  assert.deepEqual([cfg.data.config.cod, cfg.data.config.upi], [false, { id: "balaji@okaxis", name: "Bala Ji Kendra" }]);

  await u.s.put(settingsPath(), base({ counterMethods: ["CASH", "UPI"], upiId: "balaji@okaxis" }));
  res = await placeOrder("cod");
  assert.equal(res.status, 201, JSON.stringify(res.data));
  const orderId = res.data.order.id;
  await u.a.post(`/orders/${orderId}/status`, { status: "CONFIRMED" });
  res = await u.a.post("/payments", { orderId, method: "CARD", amount: 100, transactionId: "CARDSLIP01" });
  assert.deepEqual([res.status, res.data.code], [409, "PAYMENT_METHOD_DISABLED"]);
  assert.equal((await u.a.post("/payments", { orderId, method: "UDHAAR", amount: 100 })).data.code, "PAYMENT_METHOD_DISABLED");
  res = await u.a.post("/payments", { orderId, method: "CASH", amount: 100 });
  assert.equal(res.status, 201, JSON.stringify(res.data));
});

test("shop ka apna Razorpay: secret encrypted / chhupa; galat key test fail; sahi key -> online bhugtan + webhook (shop ke secret se)", async () => {
  // galat secret ka test (save nahi hota)
  let res = await u.s.post(`${settingsPath()}/test-gateway`, { provider: "razorpay", keyId: KEY_ID, keySecret: "wrongSecret123456" });
  assert.deepEqual([res.data.result.ok, res.data.result.error], [false, "Razorpay 401: wrong Key ID or Key Secret"]);
  assert.ok(!JSON.stringify(res.data).includes("wrongSecret"));

  res = await u.s.put(settingsPath(), base({ gateway: { provider: "razorpay", keyId: KEY_ID, keySecret: KEY_SECRET, webhookSecret: HOOK_SECRET } }));
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.deepEqual(res.data.settings.gateway.secrets.keySecret, { saved: true, hint: `••••${KEY_SECRET.slice(-4)}` });
  assert.ok(!JSON.stringify(res.data).includes(KEY_SECRET) && !JSON.stringify(res.data).includes(HOOK_SECRET));
  assert.deepEqual(res.data.effective.online, { enabled: true, gateway: "razorpay" });
  const row = await ShopPaymentSetting.findByPk(shopA.id);
  assert.ok(row.secretsCipher.startsWith("v1.") && !row.secretsCipher.includes(KEY_SECRET));

  // khaali secret = saved wala; saved key se test
  res = await u.s.post(`${settingsPath()}/test-gateway`, { provider: "razorpay", keyId: KEY_ID });
  assert.deepEqual(res.data.result, { ok: true, gateway: "razorpay" });

  // grahak: online order -> shop ke Razorpay par order -> webhook (shop ka secret) -> SUCCESS
  res = await placeOrder("online");
  assert.equal(res.status, 201, JSON.stringify(res.data));
  const orderId = res.data.order.id;
  res = await u.c.post("/payments/online", { orderId });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.checkout.keyId, KEY_ID);
  const gatewayOrderId = res.data.checkout.gatewayOrderId;
  const body = JSON.stringify({ event: "payment.captured", payload: { payment: { entity: { id: "pay_test123", order_id: gatewayOrderId, amount: res.data.checkout.amount } } } });
  const wrong = await fetch(`${srv.base}/payments/webhook/razorpay`, { method: "POST", headers: { "content-type": "application/json", "x-razorpay-signature": crypto.createHmac("sha256", "galat").update(body).digest("hex") }, body });
  assert.equal(wrong.status, 400);
  const ok = await fetch(`${srv.base}/payments/webhook/razorpay`, { method: "POST", headers: { "content-type": "application/json", "x-razorpay-signature": crypto.createHmac("sha256", HOOK_SECRET).update(body).digest("hex") }, body });
  assert.equal(ok.status, 200, await ok.text());
  const pays = await u.c.get(`/payments/order/${orderId}`);
  assert.equal(pays.data.order.paymentStatus, "PAID");
});

test("payment accounts: kai UPI / bank; default; galat IFSC; bhugtan kis khate mein (default / chuna); account-wise hisaab + filter; use hua khata band", async () => {
  const path = `/payments/shops/${shopA.id}/accounts`;
  let res = await u.a.post(path, { type: "BANK", label: "SBI", accountNumber: "12ab", ifsc: "XYZ" });
  assert.deepEqual(res.data.errors, { accountNumber: "ACCOUNT_NUMBER_INVALID", ifsc: "IFSC_INVALID" });
  assert.equal((await u.a.post(path, { type: "UPI", label: "PhonePe" })).data.errors.upiId, "UPI_ID_REQUIRED");
  assert.equal((await u.b.post(path, { type: "CASH", label: "Galla" })).status, 403); // doosri shop
  assert.equal((await u.c.get(`/payments/accounts?shopId=${shopA.id}`)).status, 403); // grahak nahi

  const upi1 = (await u.a.post(path, { type: "UPI", label: "PhonePe Business", upiId: "balaji@ybl", holderName: "Bala Ji Kendra" })).data.account;
  const upi2 = (await u.a.post(path, { type: "UPI", label: "GPay", upiId: "balaji@okaxis" })).data.account;
  const bank = (await u.a.post(path, { type: "BANK", label: "SBI Current", accountNumber: "30123456789", ifsc: "SBIN0001234", bankName: "SBI" })).data.account;
  assert.deepEqual([upi1.isDefault, upi2.isDefault, bank.isDefault], [true, false, true]); // har type ka pehla default
  res = await u.a.patch(`/payments/accounts/${upi2.id}`, { isDefault: true });
  assert.equal(res.data.account.isDefault, true);
  const list = (await u.a.get(`/payments/accounts?shopId=${shopA.id}`)).data.accounts;
  assert.equal(list.find((a) => a.id === upi1.id).isDefault, false);
  // Grahak ko default UPI
  assert.deepEqual((await u.c.get(`/payments/config?shopId=${shopA.id}`)).data.config.upi, { id: "balaji@okaxis", name: "GPay" });

  // order -> UPI (khata na chuna = default GPay), UPI chuna PhonePe, galat type
  await u.s.put(settingsPath(), base());
  res = await placeOrder("cod");
  const orderId = res.data.order.id;
  await u.a.post(`/orders/${orderId}/status`, { status: "CONFIRMED" });
  res = await u.a.post("/payments", { orderId, method: "UPI", amount: 50, transactionId: "UPIACC0001" });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  assert.equal(res.data.payment.account.id, upi2.id);
  res = await u.a.post("/payments", { orderId, method: "UPI", amount: 60, transactionId: "UPIACC0002", accountId: upi1.id });
  assert.equal(res.data.payment.account.label, "PhonePe Business");
  assert.equal((await u.a.post("/payments", { orderId, method: "UPI", amount: 10, transactionId: "UPIACC0003", accountId: bank.id })).data.errors.accountId, "ACCOUNT_NOT_FOR_METHOD");
  const refund = await u.a.post(`/payments/${res.data.payment.id}/refund`, { amount: 20, reason: "Kam maal" });
  assert.equal(refund.data.payment.account.id, upi1.id); // refund usi khate se

  // account-wise hisaab + filter
  const summary = (await u.a.get(`/payments/accounts?shopId=${shopA.id}`)).data.accounts;
  assert.deepEqual(summary.find((a) => a.id === upi1.id).totals, { received: 60, refunded: 20, count: 1, net: 40 });
  assert.deepEqual(summary.find((a) => a.id === upi2.id).totals, { received: 50, refunded: 0, count: 1, net: 50 });
  const filtered = (await u.a.get(`/payments?accountId=${upi2.id}`)).data.payments;
  assert.deepEqual(filtered.map((p) => p.transactionId), ["UPIACC0001"]);

  // use hua khata mitta nahi, band hota hai; default aage chala jata hai
  res = await u.a.del(`/payments/accounts/${upi2.id}`);
  assert.deepEqual(res.data, { success: true, removed: false, deactivated: true });
  const after = (await u.a.get(`/payments/accounts?shopId=${shopA.id}`)).data.accounts;
  assert.deepEqual([after.find((a) => a.id === upi2.id).status, after.find((a) => a.id === upi1.id).isDefault], ["inactive", true]);
});
