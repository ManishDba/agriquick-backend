// Dashboard (/api/dashboard) - asli server + asli database.
// Role se sahi dashboard, har widget ka data DB / reports se mel, shop / role ki pahunch, widget ki galti alag,
// banawat (dikhe / chhupe, kram, size, reset), sirf dikhne wale widgets chalte hain.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Op } from "sequelize";
import { DOMAIN, cleanup, startServer, sequelize, Shop, Category, User, createUserWithRole } from "./helpers.js";
import { Product, ProductVariant } from "../src/modules/products/models/index.js";
import { StockItem } from "../src/modules/inventory/models/index.js";
import { Order } from "../src/modules/orders/models/index.js";
import { OrderAssignment } from "../src/modules/delivery/models/index.js";
import { WishlistItem } from "../src/modules/cart/models/index.js";
import { todayInIndia } from "../src/modules/invoices/services/invoiceMath.js";
import { addDays } from "../src/modules/khata/services/khataMath.js";

const PORT = 5072;
const ENV = { NOTIFY_CONSOLE_QUIET: "true", NOTIFY_RETRY: "off", PAYMENT_GATEWAY: "mock", STORAGE_DRIVER: "local" };
const TODAY = todayInIndia();
const RANGE = `from=${addDays(TODAY, -6)}&to=${TODAY}`;
const near = (a, b, msg) => assert.ok(Math.abs(Number(a) - Number(b)) < 0.011, `${msg}: ${a} != ${b}`);

let srv;
let api;
let shopA;
let shopB;
const u = {};
const ids = {};
let seq = 0;
const rid = () => `test-dash-${Date.now()}-${++seq}`;
const as = (cookie) => ({
  get: (p) => api(p, { cookie }),
  post: (p, body) => api(p, { method: "POST", cookie, body }),
  put: (p, body) => api(p, { method: "PUT", cookie, body }),
  del: (p) => api(p, { method: "DELETE", cookie }),
});
const address = { name: "Ramesh Patil", phone: "9800000401", address: "Gangapur", city: "Nashik", state: "Maharashtra", pincode: "422013" };
const buy = async (who, items, steps = []) => {
  for (const [variantId, quantity] of items) await who.post("/cart/items", { variantId, quantity });
  const res = await who.post("/orders", { requestId: rid(), fulfillment: "pickup", billingAddress: address });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  for (const status of steps) assert.equal((await u.a.post(`/orders/${res.data.order.id}/status`, { status })).status, 200, status);
  return res.data.order.id;
};
const dash = async (who, query = "") => {
  const res = await who.get(`/dashboard?${RANGE}${query}`);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  for (const [k, w] of Object.entries(res.data.widgets)) if (w.error && !query.includes("shopId")) assert.fail(`${k}: ${w.error.code}`);
  return res.data;
};

before(async () => {
  await cleanup();
  srv = await startServer(PORT, ENV);
  api = srv.api;
  shopA = await Shop.create({ name: "Test Shop Dash A", slug: "test-shop-dash-a" });
  shopB = await Shop.create({ name: "Test Shop Dash B", slug: "test-shop-dash-b" });
  const cat = await Category.create({ name: "Test Dash Cat", slug: "test-dash-cat" });
  const p = await Product.create({ name: "Test Dash DAP", slug: "test-dash-dap", categoryId: cat.id, unit: "kg", gstRate: 5, shopId: shopA.id });
  ids.product = p.id;
  ids.v = (await ProductVariant.create({ productId: p.id, shopId: shopA.id, packSize: 50, sku: "TESTDASH-50", sellingPrice: 1000 })).id;
  await StockItem.create({ shopId: shopA.id, productId: p.id, variantId: ids.v, quantity: 20, minStock: 25 }); // kam stock
  await createUserWithRole(`dcust${DOMAIN}`, "CUSTOMER", shopA.id, { name: "Ramesh Patil" });
  await createUserWithRole(`dadmin${DOMAIN}`, "SHOP_ADMIN", shopA.id, { name: "Dash Admin" });
  await createUserWithRole(`dadminb${DOMAIN}`, "SHOP_ADMIN", shopB.id, { name: "Dash Admin B" });
  await createUserWithRole(`dsuper${DOMAIN}`, "SUPER_ADMIN", null, { name: "Dash Super" });
  await createUserWithRole(`ddp${DOMAIN}`, "DELIVERY_PARTNER", shopA.id, { name: "Dash Partner" });
  for (const [k, email] of [["c", "dcust"], ["a", "dadmin"], ["b", "dadminb"], ["s", "dsuper"], ["dp", "ddp"]]) {
    const { cookie, user } = await srv.login(`${email}${DOMAIN}`);
    u[k] = as(cookie);
    ids[k] = user.id;
  }
  ids.o1 = await buy(u.c, [[ids.v, 2]], ["CONFIRMED", "READY", "DELIVERED"]); // poora
  ids.o2 = await buy(u.c, [[ids.v, 1]], ["CONFIRMED"]); // chal raha
  ids.o3 = await buy(u.c, [[ids.v, 1]]); // PENDING
  const o1 = await Order.findByPk(ids.o1);
  assert.equal((await u.a.post("/payments", { orderId: ids.o1, method: "CASH", amount: Number(o1.grandTotal) })).status, 201);
  ids.acc = (await u.a.post("/khata/accounts", { name: "Ramesh Patil", phone: "9800000401", customerId: ids.c })).data.account.id;
  await u.a.post(`/khata/accounts/${ids.acc}/entries`, { requestId: rid(), kind: "udhar", amount: 700, description: "Beej", dueDate: addDays(TODAY, 5) });
  assert.equal((await u.c.put(`/cart/wishlist/${ids.product}`, { shopId: shopA.id })).status, 200);
  // Partner: o1 usne pahunchaya (aaj), o2 abhi uske paas (maana)
  await Order.update({ deliveryPartnerId: ids.dp, assignedAt: new Date(Date.now() - 3600_000) }, { where: { id: [ids.o1, ids.o2] } });
  await OrderAssignment.create({ orderId: ids.o2, shopId: shopA.id, partnerId: ids.dp, status: "ACCEPTED", assignedAt: new Date(), respondedAt: new Date(), deliveryStatus: "ACCEPTED" });
});

after(async () => {
  srv?.stop();
  await cleanup();
  await sequelize.close();
});

test("role se dashboard + widgets: super admin / shop admin / customer / partner; bina login 401", async () => {
  assert.equal((await api("/dashboard")).status, 401);
  const kinds = {};
  for (const k of ["s", "a", "c", "dp"]) kinds[k] = (await u[k].get("/dashboard/layout")).data.layout;
  assert.deepEqual([kinds.s.dashboard, kinds.a.dashboard, kinds.c.dashboard, kinds.dp.dashboard], ["admin", "shop", "customer", "delivery"]);
  assert.ok(kinds.s.widgets.some((w) => w.key === "topShops"));
  assert.ok(kinds.a.widgets.some((w) => w.key === "stockAlerts") && !kinds.a.widgets.some((w) => w.key === "topShops"));
  assert.deepEqual(kinds.c.widgets.map((w) => w.key), ["summary", "activeOrders", "pendingPayments", "recentOrders", "wishlist"]);
  assert.deepEqual(kinds.dp.widgets.map((w) => w.key), ["availability", "performance", "assignments", "completed"]);
  assert.equal(kinds.a.customized, false);
});

test("shop admin: aaj / range ke aankde reports + DB se mel; sirf apni shop", async () => {
  const d = await dash(u.a);
  const w = d.widgets;
  const [salesToday, salesRange, stock, udhar] = await Promise.all([
    u.a.get(`/reports/sales?from=${TODAY}&to=${TODAY}`),
    u.a.get(`/reports/sales?${RANGE}`),
    u.a.get("/reports/stock"),
    u.a.get("/reports/udhar"),
  ]);
  near(w.today.data.sales.net, salesToday.data.totals.net, "today net");
  assert.equal(w.today.data.sales.orders, 2); // o1 + o2 (o3 PENDING bikri nahi)
  assert.equal(w.today.data.toConfirm, await Order.count({ where: { shopId: shopA.id, status: "PENDING" } }));
  assert.equal(w.today.data.toPack, 1);
  near(w.kpis.data.netSales, salesRange.data.totals.net, "kpis net");
  assert.equal(w.salesTrend.data.rows.length, 7);
  assert.deepEqual([w.orderStatus.data.counts.DELIVERED, w.orderStatus.data.counts.CONFIRMED, w.orderStatus.data.counts.PENDING], [1, 1, 1]);
  assert.deepEqual([w.stockAlerts.data.totals.lowStock, w.stockAlerts.data.totals.value], [stock.data.totals.lowStock, stock.data.totals.value]);
  assert.equal(w.stockAlerts.data.items[0].variantId, ids.v);
  assert.equal(w.udhar.data.totals.outstanding, udhar.data.totals.outstanding);
  near(w.udhar.data.totals.outstanding, 700, "udhar");
  assert.equal(w.topProducts.data.rows[0].productId, ids.product);
  assert.deepEqual(w.recentOrders.data.orders.map((o) => o.id).sort(), [ids.o1, ids.o2, ids.o3].sort());
  assert.equal(w.customers.data.rows[0].customerId, ids.c);

  // Doosri shop ka admin: kuch nahi dikhta; shopA maange to report widgets par galti, orders phir bhi sirf apne
  const b = await dash(u.b);
  assert.deepEqual([b.widgets.today.data.sales.orders, b.widgets.recentOrders.data.orders.length, b.widgets.udhar.data.totals.accounts], [0, 0, 0]);
  const res = await u.b.get(`/dashboard?${RANGE}&shopId=${shopA.id}`);
  assert.equal(res.data.widgets.kpis.error.code, "REPORT_SHOP_FORBIDDEN");
  assert.equal(res.data.widgets.recentOrders.data.orders.length, 0);
});

test("super admin: platform ginti DB se, sales reports jaisi, shop-wise; ek shop chun kar", async () => {
  const d = await dash(u.s);
  const w = d.widgets;
  assert.equal(w.kpis.data.shops.total, await Shop.count());
  assert.equal(w.kpis.data.users.total, await User.count());
  assert.equal(w.users.data.byRole.CUSTOMER, await User.count({ include: [{ association: "role", where: { key: "CUSTOMER" } }] }));
  const sales = await u.s.get(`/reports/sales?${RANGE}`);
  near(w.kpis.data.sales.net, sales.data.totals.net, "platform net");
  const mine = w.topShops.data.rows.find((r) => r.shopId === shopA.id);
  assert.equal(mine.orders, 2);
  const one = await dash(u.s, `&shopId=${shopA.id}`);
  near(one.widgets.kpis.data.sales.net, (await u.a.get(`/reports/sales?${RANGE}`)).data.totals.net, "shop filter");
  assert.ok(one.widgets.recentOrders.data.orders.every((o) => o.shop.id === shopA.id));
  assert.ok(one.widgets.stock.data.items.some((i) => i.variantId === ids.v));
});

test("customer: apne orders, chal rahe (tracking), baaki paisa, wishlist - DB se; doosre ka nahi", async () => {
  const d = await dash(u.c, `&shoppingShopId=${shopA.id}`);
  const w = d.widgets;
  const mine = await Order.findAll({ where: { customerId: ids.c } });
  assert.deepEqual([w.summary.data.total, w.summary.data.delivered, w.summary.data.active], [mine.length, 1, 2]);
  assert.deepEqual(w.activeOrders.data.orders.map((o) => o.id).sort(), [ids.o2, ids.o3].sort());
  const due = mine.filter((o) => o.status !== "CANCELLED").reduce((s, o) => s + Math.max(0, Number(o.grandTotal) - Number(o.amountPaid)), 0);
  near(w.pendingPayments.data.totals.orders.amount, due, "order due");
  near(w.summary.data.due, due + 700, "due + udhar");
  assert.equal(w.wishlist.data.count, await WishlistItem.count({ where: { userId: ids.c } }));
  assert.equal(w.wishlist.data.products[0].id, ids.product);
  // Admin ka widget maange -> nahi milta
  const res = await u.c.get(`/dashboard?widgets=topShops,summary`);
  assert.deepEqual([res.data.widgets.topShops.error.code, Boolean(res.data.widgets.summary.data)], ["WIDGET_NOT_AVAILABLE", true]);
});

test("delivery partner: maane hue, range mein pahunchaye, availability + performance", async () => {
  const d = await dash(u.dp);
  const w = d.widgets;
  assert.deepEqual(w.assignments.data.assignments.map((a) => a.order.id), [ids.o2]);
  const delivered = await Order.count({ where: { deliveryPartnerId: ids.dp, status: "DELIVERED", deliveredAt: { [Op.ne]: null } } });
  assert.equal(w.completed.data.count, delivered);
  assert.deepEqual(w.completed.data.orders.map((o) => o.id), [ids.o1]);
  assert.equal(w.availability.data.availability, "OFFLINE");
  assert.equal(w.performance.data.delivered, 1);
  const old = await u.dp.get(`/dashboard?from=${addDays(TODAY, -30)}&to=${addDays(TODAY, -10)}&widgets=completed`);
  assert.equal(old.data.widgets.completed.data.count, 0);
});

test("banawat: chhupao / kram / size save; sirf dikhne wale chalte; galat key / size 400; reset", async () => {
  let res = await u.a.get("/dashboard/layout");
  const keys = res.data.layout.widgets.map((w) => w.key);
  const custom = [{ key: "stockAlerts", visible: true, size: "lg" }, { key: "today", visible: true }, { key: "salesTrend", visible: false }];
  res = await u.a.put("/dashboard/layout", { widgets: custom });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const saved = res.data.layout;
  assert.equal(saved.customized, true);
  assert.deepEqual(saved.widgets.slice(0, 3).map((w) => [w.key, w.visible, w.size]), [["stockAlerts", true, "lg"], ["today", true, "lg"], ["salesTrend", false, "lg"]]);
  assert.equal(saved.widgets.length, keys.length); // baaki widgets aakhir mein (default)
  const d = await u.a.get(`/dashboard?${RANGE}`);
  assert.ok(!("salesTrend" in d.data.widgets)); // chhupa -> chala hi nahi
  assert.ok("stockAlerts" in d.data.widgets);
  assert.equal((await u.a.put("/dashboard/layout", { widgets: [{ key: "topShops", visible: true }] })).data.code, "WIDGET_NOT_AVAILABLE");
  assert.equal((await u.a.put("/dashboard/layout", { widgets: [{ key: "today", visible: true, size: "xl" }] })).data.errors["widgets.0.size"], "WIDGET_SIZE_INVALID");
  assert.equal((await u.a.put("/dashboard/layout", { widgets: [{ key: "today", visible: true }, { key: "today", visible: false }] })).status, 400);
  assert.equal((await u.a.put("/dashboard/layout", { widgets: [] })).data.errors.widgets, "LAYOUT_INVALID");
  // Doosre user ki banawat alag
  assert.equal((await u.b.get("/dashboard/layout")).data.layout.customized, false);
  res = await u.a.del("/dashboard/layout");
  assert.deepEqual([res.data.layout.customized, res.data.layout.widgets.map((w) => w.key)], [false, keys]);
  assert.equal((await u.a.get(`/dashboard?from=${TODAY}&to=${addDays(TODAY, -3)}`)).data.errors.from, "RANGE_INVALID");
});
