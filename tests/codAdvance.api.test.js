// COD + advance: shop kam se kam % tay kare, grahak chune, advance online, baaki delivery par - asli server + local DB, mock gateway.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { DOMAIN, cleanup, startServer, sequelize, Shop, Category, createUserWithRole } from "./helpers.js";
import { Product, ProductVariant } from "../src/modules/products/models/index.js";
import { StockItem } from "../src/modules/inventory/models/index.js";
import { ShopPaymentSetting } from "../src/modules/payments/models/index.js";
import { advanceFor } from "../src/modules/orders/services/advance.js";

let srv;
let api;
let shop;
let variantId;
let seq = 0;
const u = {};
const as = (cookie) => ({ get: (p) => api(p, { cookie }), post: (p, body = {}) => api(p, { method: "POST", cookie, body }), patch: (p, body) => api(p, { method: "PATCH", cookie, body }) });
const ADDR = { name: "Ramesh", phone: "9822045190", address: "Gat 12", city: "Wagholi", state: "Maharashtra", pincode: "412207" };
const setCod = (body) => u.a.patch(`/payments/shops/${shop.id}/cod`, body);
const place = async (extra = {}) => {
  await u.c.post("/cart/items", { variantId, quantity: 1 });
  return u.c.post("/orders", { requestId: `test-cod-${Date.now()}-${++seq}`, fulfillment: "delivery", paymentMethod: "cod", deliveryAddress: ADDR, billingSameAsDelivery: true, ...extra });
};
const pay = async (orderId, part, outcome = "success") => {
  const res = await u.c.post("/payments/online", { orderId, part });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  await u.c.post("/payments/online/mock-complete", { paymentId: res.data.payment.id, outcome });
  return res.data.payment.amount;
};
const order = async (id, who = u.c) => (await who.get(`/orders/${id}`)).data.order;

before(async () => {
  await cleanup();
  srv = await startServer(5068, { PAYMENT_GATEWAY: "mock" });
  api = srv.api;
  shop = await Shop.create({ name: "Test Shop Cod", slug: "test-shop-cod" });
  const cat = await Category.create({ name: "Test Cod Cat", slug: "test-cod-cat" });
  const p = await Product.create({ name: "Test Cod Urea", slug: "test-cod-urea", categoryId: cat.id, unit: "kg", gstRate: 0, shopId: shop.id });
  variantId = (await ProductVariant.create({ productId: p.id, shopId: shop.id, packSize: 45, sku: "TESTCOD-45", sellingPrice: 301 })).id;
  await StockItem.create({ shopId: shop.id, productId: p.id, variantId, quantity: 50 });
  await createUserWithRole(`codc${DOMAIN}`, "CUSTOMER", shop.id);
  await createUserWithRole(`coda${DOMAIN}`, "SHOP_ADMIN", shop.id);
  for (const [k, e] of [["c", "codc"], ["a", "coda"]]) u[k] = as((await srv.login(`${e}${DOMAIN}`)).cookie);
});
after(async () => {
  srv?.stop();
  await cleanup();
  await sequelize.close();
});

test("advanceFor: poora rupaya upar; total se zyada nahi; 0 = 0", () => {
  assert.deepEqual([advanceFor(301, 25), advanceFor(300, 50), advanceFor(0.4, 75), advanceFor(500, 0)], [76, 150, 0.4, 0]);
});

test("advance band: COD pehle jaisa, order turant confirm", async () => {
  assert.equal((await u.c.get(`/payments/config?shopId=${shop.id}`)).data.config.codAdvance, null);
  const o = (await place()).data.order;
  assert.deepEqual([o.advanceAmount, o.advanceDue], [0, 0]);
  assert.equal((await u.a.post(`/orders/${o.id}/status`, { status: "CONFIRMED" })).status, 200);
});

test("setting: galat % nahi; customer nahi badal sakta; sirf enabled bhejne par % wahi; options min se upar", async () => {
  assert.equal((await setCod({ enabled: true, advancePercent: 30 })).data.errors.advancePercent, "COD_ADVANCE_INVALID");
  assert.equal((await u.c.patch(`/payments/shops/${shop.id}/cod`, { enabled: true, advancePercent: 0 })).status, 403);
  assert.equal((await setCod({ enabled: true, advancePercent: 50 })).data.settings.codAdvancePercent, 50);
  assert.equal((await setCod({ enabled: true })).data.settings.codAdvancePercent, 50);
  assert.deepEqual((await u.c.get(`/payments/config?shopId=${shop.id}`)).data.config.codAdvance, { min: 50, options: [50, 75] });
});

test("order: kam % / bina % nahi; pickup par advance nahi; advance ke bina confirm nahi; fail -> dobara; baaki delivery par", async () => {
  await setCod({ enabled: true, advancePercent: 25 });
  for (const codAdvancePercent of [undefined, 10, 100]) assert.equal((await place({ codAdvancePercent })).data.code, "COD_ADVANCE_REQUIRED");
  const pickup = await place({ fulfillment: "pickup", deliveryAddress: undefined, billingAddress: ADDR });
  assert.equal(pickup.data.order.advanceAmount, 0, JSON.stringify(pickup.data));

  const o = (await place({ codAdvancePercent: 25 })).data.order;
  assert.deepEqual([o.advanceAmount, o.advanceDue, o.amountDue], [76, 76, 301]);
  assert.deepEqual((await order(o.id, u.a)).actions.next, []);
  assert.equal((await u.a.post(`/orders/${o.id}/status`, { status: "CONFIRMED" })).data.code, "COD_ADVANCE_NOT_PAID");
  assert.equal(await pay(o.id, "advance", "failure"), 76);
  assert.equal((await order(o.id)).advanceDue, 76);
  assert.equal(await pay(o.id, "advance"), 76);
  const paid = await order(o.id);
  assert.deepEqual([paid.paymentStatus, paid.amountPaid, paid.advanceDue, paid.amountDue], ["PARTIALLY_PAID", 76, 0, 225]);
  assert.equal((await u.c.post("/payments/online", { orderId: o.id, part: "advance" })).data.code, "NOTHING_DUE");
  assert.equal((await u.a.post(`/orders/${o.id}/status`, { status: "CONFIRMED" })).status, 200);
  // baaki cash dukaan / delivery par darj -> PAID
  assert.equal((await u.a.post("/payments", { orderId: o.id, method: "CASH", amount: 225, requestId: `test-cod-pay-${Date.now()}` })).status, 201);
  assert.equal((await order(o.id)).paymentStatus, "PAID");
});

test("advance ki jagah poora online; chhoot se total ghata to advance utna hi; bina advance cancel", async () => {
  const full = (await place({ codAdvancePercent: 75 })).data.order;
  assert.equal(full.advanceAmount, 226);
  assert.equal(await pay(full.id), 301);
  assert.equal((await order(full.id)).paymentStatus, "PAID");
  const cut = (await place({ codAdvancePercent: 75 })).data.order;
  await u.a.patch(`/orders/${cut.id}/discount`, { discount: 201 });
  assert.equal((await order(cut.id)).advanceDue, 100);
  assert.equal((await u.c.post(`/orders/${cut.id}/cancel`, { reason: "Test" })).data.order.status, "CANCELLED");
});

test("online band: advance wala COD order nahi; advance chalu nahi ho sakta", async () => {
  await ShopPaymentSetting.update({ gatewayProvider: "off" }, { where: { shopId: shop.id } });
  assert.equal((await place({ codAdvancePercent: 25 })).data.code, "PAYMENT_METHOD_DISABLED");
  assert.equal((await setCod({ enabled: true, advancePercent: 25 })).data.code, "COD_ADVANCE_NEEDS_ONLINE");
  assert.equal((await setCod({ enabled: true, advancePercent: 0 })).status, 200);
  assert.equal((await place()).status, 201);
});
