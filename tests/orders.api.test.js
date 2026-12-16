// Order Management (/api/orders) - asli server + asli database.
// Cart -> order, duplicate / overselling se bachav, stock (reserve -> bikri / wapas), status + itihaas, pahunch.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { DOMAIN, cleanup, startServer, sequelize, Shop, Category, createUserWithRole } from "./helpers.js";
import { Product, ProductVariant } from "../src/modules/products/models/index.js";
import { StockItem, StockMovement } from "../src/modules/inventory/models/index.js";
import { Order } from "../src/modules/orders/models/index.js";

let srv;
let api;
let login;
let shopA;
let shopB;
const ids = {};
const u = {}; // c, c2 (customers), a (shop A admin), b (shop B admin), dp, s (super)

const as = (cookie) => ({
  get: (path) => api(path, { cookie }),
  post: (path, body) => api(path, { method: "POST", cookie, body }),
  patch: (path, body) => api(path, { method: "PATCH", cookie, body }),
  del: (path) => api(path, { method: "DELETE", cookie }),
});

const variant = async (name, shopId, { price, gstRate, taxInclusive }) => {
  const p = await Product.create({ name, slug: name.toLowerCase().replace(/\s+/g, "-"), categoryId: ids.cat, unit: "kg", gstRate, taxInclusive, shopId });
  return ProductVariant.create({ productId: p.id, shopId, packSize: 45, sku: `${name.replace(/\W/g, "").toUpperCase()}-45`, sellingPrice: price, purchasePrice: price / 2 });
};
const stockOf = async (variantId) => {
  const s = await StockItem.findOne({ where: { shopId: shopA.id, variantId } });
  return { quantity: Number(s.quantity), reserved: Number(s.reserved) };
};

const ADDRESS = { name: "Ramesh Kulkarni", phone: "98220 45190", address: "Gat 12, Wagholi", landmark: "Near temple", city: "Wagholi", state: "Maharashtra", pincode: "412207" };
let seq = 0;
const rid = () => `test-req-${Date.now()}-${++seq}`;
const pickup = (extra = {}) => ({ requestId: rid(), fulfillment: "pickup", billingAddress: ADDRESS, ...extra });
const addToCart = (who, variantId, quantity) => who.post("/cart/items", { variantId, quantity });

before(async () => {
  await cleanup();
  srv = await startServer(5083, { ORDER_DELIVERY_CHARGE: "40", NOTIFY_OTP_EMAIL_PROVIDER: "console", NOTIFY_CONSOLE_QUIET: "true" });
  ({ api, login } = srv);
  shopA = await Shop.create({ name: "Test Shop Ord A", slug: "test-shop-ord-a", phone: "+919822011400", address: "Plot 14, Market Yard", city: "Pune", state: "Maharashtra", pincode: "411037" });
  shopB = await Shop.create({ name: "Test Shop Ord B", slug: "test-shop-ord-b" });
  ids.cat = (await Category.create({ name: "Test Ord Cat", slug: "test-ord-cat" })).id;
  ids.urea = (await variant("Test Ord Urea", null, { price: 300, gstRate: 5, taxInclusive: true })).id; // GST shamil
  ids.dap = (await variant("Test Ord DAP", shopA.id, { price: 1000, gstRate: 18, taxInclusive: false })).id; // GST upar se
  for (const [v, quantity] of [[ids.urea, 10], [ids.dap, 5]]) {
    const pv = await ProductVariant.findByPk(v);
    await StockItem.create({ shopId: shopA.id, productId: pv.productId, variantId: v, quantity });
  }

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

test("pahunch: bina login 401; delivery/admin order nahi de sakte; delivery ko sirf apne assign hue", async () => {
  assert.equal((await api("/orders")).status, 401);
  assert.equal((await u.dp.get("/orders")).data.pagination.total, 0); // delivery partner: sirf apne assign hue (abhi koi nahi)
  assert.equal((await u.dp.post("/orders", pickup())).status, 403);
  assert.equal((await u.a.post("/orders", pickup())).status, 403);
  assert.equal((await u.c.post("/orders/1/status", { status: "CONFIRMED" })).status, 403);
});

test("checkout info: shop ka pickup pata, delivery charge, profile se naam", async () => {
  const res = await u.c.get("/orders/checkout");
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const info = res.data.checkout;
  assert.equal(info.shopId, shopA.id);
  assert.equal(info.pickupAddress.address, "Plot 14, Market Yard");
  assert.equal(info.deliveryCharge, 40);
  assert.equal(info.billingAddress.name, "Ramesh");
});

test("order dena: validation (pate ki galti sahi field par), khaali cart", async () => {
  let res = await u.c.post("/orders", { fulfillment: "ship" });
  assert.equal(res.status, 400);
  assert.equal(res.data.errors.requestId, "REQUEST_ID_INVALID");
  assert.equal(res.data.errors.fulfillment, "FULFILLMENT_INVALID");
  res = await u.c.post("/orders", { requestId: rid(), fulfillment: "delivery" });
  assert.equal(res.data.errors.deliveryAddress, "ADDRESS_REQUIRED");
  res = await u.c.post("/orders", { requestId: rid(), fulfillment: "delivery", deliveryAddress: { ...ADDRESS, pincode: "0123", phone: "12", city: "" } });
  assert.deepEqual(res.data.errors, { "deliveryAddress.phone": "PHONE_INVALID", "deliveryAddress.city": "CITY_REQUIRED", "deliveryAddress.pincode": "PINCODE_INVALID" });
  res = await u.c.post("/orders", { requestId: rid(), fulfillment: "delivery", deliveryAddress: ADDRESS, billingSameAsDelivery: false });
  assert.equal(res.data.errors.billingAddress, "ADDRESS_REQUIRED");
  assert.equal((await u.c.post("/orders", pickup())).data.code, "CART_EMPTY");
});

test("cart -> order: number, copy, GST, stock reserve, itihaas, cart khaali; wahi requestId dobara = wahi order", async () => {
  await addToCart(u.c, ids.urea, 2);
  await addToCart(u.c, ids.dap, 1);
  const body = pickup({ note: "Subah aaunga" });
  const res = await u.c.post("/orders", body);
  assert.equal(res.status, 201, JSON.stringify(res.data));
  const o = res.data.order;
  assert.match(o.orderNumber, /^AQ-\d{5,}$/);
  assert.equal(o.status, "PENDING");
  assert.equal(o.fulfillment, "pickup");
  assert.equal(o.paymentMethod, "cod");
  assert.equal(o.paymentStatus, "PENDING");
  assert.equal(o.contactPhone, "+919822045190"); // ek roop mein
  assert.equal(o.pickupAddress.city, "Pune");
  assert.equal(o.deliveryAddress, null);
  assert.equal(o.customerNote, "Subah aaunga");
  // urea 2 x 300 (5% shamil) + DAP 1000 (+18%)
  assert.deepEqual(o.totals, { itemCount: 2, totalQuantity: 3, subtotal: 1600, discountTotal: 0, taxableTotal: 1571.43, gstTotal: 208.57, deliveryCharge: 0, grandTotal: 1780 });
  assert.deepEqual(o.items.map((i) => [i.variantName, i.quantity, i.unitPrice, i.lineTotal]), [["45 kg", 2, 300, 600], ["45 kg", 1, 1000, 1180]]);
  assert.equal(o.items[0].sku, "TESTORDUREA-45");
  assert.deepEqual(o.history.map((h) => [h.fromStatus, h.toStatus]), [[null, "PENDING"]]);
  assert.deepEqual(o.actions, { next: [], cancel: true, discount: false });
  assert.deepEqual(await stockOf(ids.urea), { quantity: 10, reserved: 2 }); // haath ka stock wahi
  assert.equal((await u.c.get("/cart")).data.cart.items.length, 0);

  const again = await u.c.post("/orders", body); // double click / retry
  assert.equal(again.status, 200);
  assert.equal(again.data.duplicate, true);
  assert.equal(again.data.order.id, o.id);
  assert.equal(await Order.count({ where: { customerId: o.customer.id } }), 1);
  ids.pickupOrder = o.id;
});

test("ek saath do 'Place order': alag requestId -> ek hi order; wahi requestId -> ek hi order", async () => {
  await addToCart(u.c, ids.dap, 1);
  let results = await Promise.all([u.c.post("/orders", pickup()), u.c.post("/orders", pickup())]);
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
  assert.equal(results.find((r) => r.status === 409).data.code, "CART_EMPTY");

  await addToCart(u.c, ids.dap, 1);
  const body = pickup();
  results = await Promise.all([u.c.post("/orders", body), u.c.post("/orders", body)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 201]);
  assert.equal(results[0].data.order.id, results[1].data.order.id);
  assert.deepEqual(await stockOf(ids.dap), { quantity: 5, reserved: 3 });
});

test("overselling nahi: 8 bacha, do customer 8-8 ek saath -> ek hi order, doosre ki cart bachi", async () => {
  await addToCart(u.c, ids.urea, 8);
  await addToCart(u.c2, ids.urea, 8);
  const results = await Promise.all([u.c.post("/orders", pickup()), u.c2.post("/orders", pickup())]);
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
  const lost = results.find((r) => r.status === 409).data;
  assert.ok(["STOCK_INSUFFICIENT", "CART_NOT_READY"].includes(lost.code), lost.code);
  assert.deepEqual(await stockOf(ids.urea), { quantity: 10, reserved: 10 });
  const loser = results[0].status === 409 ? u.c : u.c2;
  const cart = (await loser.get("/cart")).data.cart;
  assert.equal(cart.items[0].quantity, 8); // order nahi bana to cart wahi
  assert.equal(cart.items[0].issue, "out_of_stock");
  assert.equal((await loser.del("/cart")).data.cart.items.length, 0);
  ids.bigOrder = results.find((r) => r.status === 201).data.order.id;
  ids.bigOwner = loser === u.c ? u.c2 : u.c;
});

test("cancel: customer PENDING mein (stock wapas); doosra customer / doosri shop ko order dikhta hi nahi", async () => {
  assert.equal((await (ids.bigOwner === u.c ? u.c2 : u.c).post(`/orders/${ids.bigOrder}/cancel`, {})).status, 404);
  assert.equal((await u.b.get(`/orders/${ids.bigOrder}`)).status, 404);
  const res = await ids.bigOwner.post(`/orders/${ids.bigOrder}/cancel`, { reason: "Galti se order hua" });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.order.status, "CANCELLED");
  assert.equal(res.data.order.cancelReason, "Galti se order hua");
  assert.deepEqual(await stockOf(ids.urea), { quantity: 10, reserved: 2 });
  assert.equal((await ids.bigOwner.post(`/orders/${ids.bigOrder}/cancel`, {})).data.code, "ORDER_CANCEL_NOT_ALLOWED");
  assert.deepEqual(res.data.order.history.map((h) => h.toStatus), ["PENDING", "CANCELLED"]);
});

test("shop admin: list (apni shop, ginti), discount, pickup flow -> DELIVERED par stock ki bikri", async () => {
  let res = await u.a.get("/orders?search=AQ-");
  assert.equal(res.status, 200);
  assert.equal(res.data.counts.CANCELLED, 1);
  assert.ok(res.data.orders.every((o) => o.shop.id === shopA.id));
  assert.equal((await u.b.get("/orders")).data.pagination.total, 0);
  assert.equal((await u.c2.get("/orders")).data.orders.every((o) => o.contactName), true);

  const id = ids.pickupOrder;
  res = await u.a.get(`/orders/${id}`);
  assert.deepEqual(res.data.order.actions, { next: ["CONFIRMED"], cancel: true, discount: true });
  assert.equal((await u.c.patch(`/orders/${id}/discount`, { discount: 10 })).status, 403);
  assert.equal((await u.a.patch(`/orders/${id}/discount`, { discount: 5000 })).data.errors.discount, "DISCOUNT_TOO_HIGH");
  res = await u.a.patch(`/orders/${id}/discount`, { discount: 160 });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  // 10% har line: urea 540 (GST shamil), DAP 900 + 18%
  assert.deepEqual(res.data.order.totals, { itemCount: 2, totalQuantity: 3, subtotal: 1600, discountTotal: 160, taxableTotal: 1414.29, gstTotal: 187.71, deliveryCharge: 0, grandTotal: 1602 });

  assert.equal((await u.a.post(`/orders/${id}/status`, { status: "READY" })).data.code, "STATUS_CHANGE_NOT_ALLOWED");
  assert.equal((await u.a.post(`/orders/${id}/status`, { status: "PENDING" })).data.errors.status, "STATUS_INVALID");
  for (const status of ["CONFIRMED", "PROCESSING"]) {
    res = await u.a.post(`/orders/${id}/status`, { status });
    assert.equal(res.status, 200, JSON.stringify(res.data));
  }
  assert.equal((await u.c.post(`/orders/${id}/cancel`, {})).data.code, "ORDER_CANCEL_NOT_ALLOWED"); // kaam shuru
  assert.equal((await u.a.patch(`/orders/${id}/discount`, { discount: 0 })).data.code, "DISCOUNT_NOT_ALLOWED");
  res = await u.a.post(`/orders/${id}/status`, { status: "READY", note: "Loading bay 2" });
  assert.deepEqual(res.data.order.actions.next, ["DELIVERED"]); // pickup: OUT_FOR_DELIVERY nahi
  assert.equal((await u.a.post(`/orders/${id}/status`, { status: "OUT_FOR_DELIVERY" })).data.code, "STATUS_CHANGE_NOT_ALLOWED");
  assert.deepEqual(await stockOf(ids.urea), { quantity: 10, reserved: 2 }); // abhi bikri nahi

  res = await u.a.post(`/orders/${id}/status`, { status: "DELIVERED" });
  const o = res.data.order;
  assert.equal(o.stockDeducted, true);
  assert.ok(o.deliveredAt);
  assert.deepEqual(o.history.map((h) => h.toStatus), ["PENDING", "CONFIRMED", "PROCESSING", "READY", "DELIVERED"]);
  assert.equal(o.history[3].note, "Loading bay 2");
  assert.deepEqual(await stockOf(ids.urea), { quantity: 8, reserved: 0 });
  assert.deepEqual(await stockOf(ids.dap), { quantity: 4, reserved: 2 });
  const moves = await StockMovement.findAll({ where: { referenceType: "order", referenceId: id } });
  assert.deepEqual(moves.map((m) => [m.reason, Number(m.quantityChange)]).sort(), [["sale", -1], ["sale", -2]]);
  assert.equal((await u.a.post(`/orders/${id}/status`, { status: "CANCELLED" })).data.code, "STATUS_CHANGE_NOT_ALLOWED");
});

test("ghar delivery: charge, billing = delivery pata, OUT_FOR_DELIVERY par bikri (DELIVERED par dobara nahi)", async () => {
  await addToCart(u.c2, ids.dap, 1);
  let res = await u.c2.post("/orders", { requestId: rid(), fulfillment: "delivery", deliveryAddress: ADDRESS, billingSameAsDelivery: true });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  const o = res.data.order;
  assert.equal(o.totals.deliveryCharge, 40);
  assert.equal(o.totals.grandTotal, 1220);
  assert.equal(o.deliveryAddress.pincode, "412207");
  assert.deepEqual(o.billingAddress, o.deliveryAddress);
  assert.equal(o.pickupAddress, null);

  // Platform admin bhi sambhal sakta hai
  for (const status of ["CONFIRMED", "READY"]) assert.equal((await u.s.post(`/orders/${o.id}/status`, { status })).status, 200);
  res = await u.a.post(`/orders/${o.id}/status`, { status: "OUT_FOR_DELIVERY" });
  assert.equal(res.data.order.stockDeducted, true);
  assert.deepEqual(res.data.order.actions, { next: ["DELIVERED"], cancel: false, discount: false });
  assert.deepEqual(await stockOf(ids.dap), { quantity: 3, reserved: 2 });
  await u.a.post(`/orders/${o.id}/status`, { status: "DELIVERED" });
  assert.deepEqual(await stockOf(ids.dap), { quantity: 3, reserved: 2 }); // dobara nahi
  assert.equal(await StockMovement.count({ where: { referenceType: "order", referenceId: o.id } }), 1);

  // Shop READY tak cancel kar sakti hai (stock wapas)
  const other = (await u.a.get("/orders?status=PENDING")).data.orders[0];
  await u.a.post(`/orders/${other.id}/status`, { status: "CONFIRMED" });
  await u.a.post(`/orders/${other.id}/status`, { status: "READY" });
  res = await u.a.post(`/orders/${other.id}/status`, { status: "CANCELLED", note: "Customer nahi aaya" });
  assert.equal(res.data.order.status, "CANCELLED");
  assert.equal(res.data.order.cancelReason, "Customer nahi aaya");
  assert.deepEqual(await stockOf(ids.dap), { quantity: 3, reserved: 1 });
});

test("list filters + platform shop filter + customer sirf apne", async () => {
  let res = await u.s.get(`/orders?shopId=${shopA.id}&fulfillment=delivery`);
  assert.equal(res.data.orders.length, 1);
  assert.equal(res.data.orders[0].items[0].productName, "Test Ord DAP");
  assert.equal((await u.s.get(`/orders?shopId=${shopB.id}`)).data.pagination.total, 0);
  assert.equal((await u.a.get("/orders?status=SHIPPED")).data.errors.status, "STATUS_INVALID");
  const mine = (await u.c2.get("/orders")).data;
  assert.ok(mine.orders.length >= 1);
  const all = (await u.a.get("/orders?limit=100")).data;
  assert.ok(all.pagination.total > mine.pagination.total);
  res = await u.a.get(`/orders?search=${encodeURIComponent("9822045190")}`);
  assert.equal(res.data.pagination.total, all.pagination.total); // sabka mobile wahi
});
