// Reports & Analytics (/api/reports) - asli server + asli database. Har aankda DB ki asli rows se milaya:
// bikri (day / month), product / category, P&L (asli kharid ka daam + kharche), kharid, stock + keemat,
// customer + udhar (umar), payments + baaki, delivery, PDF / Excel, kharche CRUD, pahunch (shop / platform).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Op } from "sequelize";
import { DOMAIN, cleanup, startServer, sequelize, Shop, Category, Supplier, createUserWithRole } from "./helpers.js";
import { Product, ProductVariant } from "../src/modules/products/models/index.js";
import { StockItem } from "../src/modules/inventory/models/index.js";
import { Order, OrderItem } from "../src/modules/orders/models/index.js";
import { PurchaseReceipt } from "../src/modules/purchases/models/index.js";
import { OrderAssignment } from "../src/modules/delivery/models/index.js";
import { Expense } from "../src/modules/reports/models/index.js";
import { todayInIndia } from "../src/modules/invoices/services/invoiceMath.js";
import { addDays } from "../src/modules/khata/services/khataMath.js";

const PORT = 5073;
const ENV = { NOTIFY_CONSOLE_QUIET: "true", NOTIFY_RETRY: "off", PAYMENT_GATEWAY: "mock", STORAGE_DRIVER: "local" };
const TODAY = todayInIndia();
const FROM = addDays(TODAY, -6);
const money = (v) => Math.round(Number(v || 0) * 100) / 100;
const near = (a, b, msg) => assert.ok(Math.abs(Number(a) - Number(b)) < 0.011, `${msg}: ${a} != ${b}`);

let srv;
let api;
let shopA;
let shopB;
const u = {};
const ids = {};
let seq = 0;
const rid = () => `test-rep-${Date.now()}-${++seq}`;
const as = (cookie) => ({
  cookie,
  get: (p) => api(p, { cookie }),
  post: (p, body) => api(p, { method: "POST", cookie, body }),
  patch: (p, body) => api(p, { method: "PATCH", cookie, body }),
  del: (p) => api(p, { method: "DELETE", cookie }),
});
const q = (params = {}) => `?${new URLSearchParams({ from: FROM, to: TODAY, ...params })}`;
const address = { name: "Ramesh Patil", phone: "9800000301", address: "Gangapur", city: "Nashik", state: "Maharashtra", pincode: "422013" };
const buy = async (items, steps = []) => {
  for (const [variantId, quantity] of items) await u.c.post("/cart/items", { variantId, quantity });
  const res = await u.c.post("/orders", { requestId: rid(), fulfillment: "pickup", billingAddress: address });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  for (const status of steps) assert.equal((await u.a.post(`/orders/${res.data.order.id}/status`, { status })).status, 200, status);
  return res.data.order.id;
};

before(async () => {
  await cleanup();
  srv = await startServer(PORT, ENV);
  api = srv.api;
  shopA = await Shop.create({ name: "Test Shop Report A", slug: "test-shop-report-a", state: "Maharashtra" });
  shopB = await Shop.create({ name: "Test Shop Report B", slug: "test-shop-report-b" });
  ids.cat1 = (await Category.create({ name: "Test Rep Fertiliser", slug: "test-rep-fert" })).id;
  ids.cat2 = (await Category.create({ name: "Test Rep Seeds", slug: "test-rep-seed" })).id;
  for (const [k, name, cat, price] of [["dap", "Test Rep DAP", ids.cat1, 1350], ["urea", "Test Rep Urea", ids.cat1, 300], ["seed", "Test Rep Seed", ids.cat2, 500]]) {
    const p = await Product.create({ name, slug: `test-rep-${k}`, categoryId: cat, unit: "kg", gstRate: 5, shopId: shopA.id });
    ids[k] = p.id;
    ids[`${k}V`] = (await ProductVariant.create({ productId: p.id, shopId: shopA.id, packSize: 50, sku: `TESTREP-${k}`, sellingPrice: price })).id;
  }
  await StockItem.create({ shopId: shopA.id, productId: ids.seed, variantId: ids.seedV, quantity: 40 }); // opening stock: kharid ka daam nahi
  ids.sup = (await Supplier.create({ shopId: shopA.id, name: "Test Rep Supplier", phone: "+919822045199" })).id;
  await createUserWithRole(`repcust${DOMAIN}`, "CUSTOMER", shopA.id, { name: "Ramesh Patil", phone: "+919800000301" });
  await createUserWithRole(`repadmin${DOMAIN}`, "SHOP_ADMIN", shopA.id, { name: "Rep Admin" });
  await createUserWithRole(`repadminb${DOMAIN}`, "SHOP_ADMIN", shopB.id, { name: "Rep Admin B" });
  await createUserWithRole(`repsuper${DOMAIN}`, "SUPER_ADMIN", null, { name: "Rep Super" });
  ids.dp = (await createUserWithRole(`repdp${DOMAIN}`, "DELIVERY_PARTNER", shopA.id, { name: "Rep Partner" })).id;
  for (const [k, email] of [["c", "repcust"], ["a", "repadmin"], ["b", "repadminb"], ["s", "repsuper"]]) {
    const { cookie, user } = await srv.login(`${email}${DOMAIN}`);
    u[k] = as(cookie);
    ids[k] = user.id;
  }

  // Kharid: DAP 10 x 1000, Urea 20 x 200 (5% GST) -> aaya, 5000 diya
  let res = await u.a.post("/purchases", { supplierId: ids.sup, items: [{ variantId: ids.dapV, quantity: 10, unitPrice: 1000, gstRate: 5 }, { variantId: ids.ureaV, quantity: 20, unitPrice: 200, gstRate: 5 }] });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  const po = res.data.purchase;
  assert.equal((await u.a.post(`/purchases/${po.id}/order`)).status, 200);
  res = await u.a.post(`/purchases/${po.id}/receive`, { items: po.items.map((i) => ({ itemId: i.id, quantity: i.quantity })) });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal((await u.a.post(`/purchases/${po.id}/payments`, { amount: 5000, method: "cash" })).status, 200);
  ids.po = po.id;

  // Bikri: o1 poora (DAP 2, Urea 5, Seed 1), o2 sirf confirm (DAP 1), o3 cancel, o4 PENDING (bikri nahi)
  ids.o1 = await buy([[ids.dapV, 2], [ids.ureaV, 5], [ids.seedV, 1]], ["CONFIRMED", "READY", "DELIVERED"]);
  ids.o2 = await buy([[ids.dapV, 1]], ["CONFIRMED"]);
  ids.o3 = await buy([[ids.ureaV, 1]], ["CONFIRMED"]);
  assert.equal((await u.a.post(`/orders/${ids.o3}/status`, { status: "CANCELLED", note: "Galti" })).status, 200);
  ids.o4 = await buy([[ids.ureaV, 2]]);

  // Payments: o1 poora CASH + 100 refund, o2 500 UPI (baaki rehta hai)
  const o1 = await Order.findByPk(ids.o1);
  res = await u.a.post("/payments", { orderId: ids.o1, method: "CASH", amount: Number(o1.grandTotal) });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  assert.equal((await u.a.post(`/payments/${res.data.payment.id}/refund`, { amount: 100, reason: "Kam maal" })).status, 201);
  assert.equal((await u.a.post("/payments", { orderId: ids.o2, method: "UPI", amount: 500, transactionId: "UPIREP001" })).status, 201);

  // Udhar: Ramesh ka khata 800 (purana, overdue) + Suresh 300 (aage due)
  res = await u.a.post("/khata/accounts", { name: "Ramesh Patil", phone: "9800000301", customerId: ids.c });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  ids.acc1 = res.data.account.id;
  res = await u.a.post(`/khata/accounts/${ids.acc1}/entries`, { requestId: rid(), kind: "udhar", amount: 800, description: "Beej", entryDate: addDays(TODAY, -50), dueDate: addDays(TODAY, -40) });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  ids.acc2 = (await u.a.post("/khata/accounts", { name: "Suresh More", phone: "9800000302" })).data.account.id;
  await u.a.post(`/khata/accounts/${ids.acc2}/entries`, { requestId: rid(), kind: "udhar", amount: 300, description: "Khad", dueDate: addDays(TODAY, 10) });

  // Delivery (partner ke records): 1 pahuncha (60 min, nikla se 40), 1 fail, 1 mana
  const now = Date.now();
  const at = (min) => new Date(now - 90 * 60_000 + min * 60_000);
  await OrderAssignment.create({ orderId: ids.o1, shopId: shopA.id, partnerId: ids.dp, status: "COMPLETED", assignedAt: at(0), respondedAt: at(10), pickedUpAt: at(20), completedAt: at(60), deliveryStatus: "DELIVERED" });
  await OrderAssignment.create({ orderId: ids.o2, shopId: shopA.id, partnerId: ids.dp, status: "FAILED", assignedAt: at(0), respondedAt: at(5), pickedUpAt: at(15), failedAt: at(50), deliveryStatus: "FAILED", failureReason: "WRONG_ADDRESS" });
  await OrderAssignment.create({ orderId: ids.o2, shopId: shopA.id, partnerId: ids.dp, status: "REJECTED", assignedAt: at(0), respondedAt: at(2), deliveryStatus: "ASSIGNED" });
});

after(async () => {
  srv?.stop();
  await cleanup();
  await sequelize.close();
});

const saleOrders = () => Order.findAll({ where: { id: [ids.o1, ids.o2] } });

test("pahunch + validation: customer 403; shop admin sirf apni shop (doosri 403); galat range / groupBy", async () => {
  assert.equal((await u.c.get(`/reports/sales${q()}`)).status, 403);
  assert.equal((await api(`/reports/sales${q()}`)).status, 401);
  let res = await u.b.get(`/reports/sales${q({ shopId: shopA.id })}`);
  assert.deepEqual([res.status, res.data.code], [403, "REPORT_SHOP_FORBIDDEN"]);
  res = await u.b.get(`/reports/sales${q()}`);
  assert.deepEqual([res.status, res.data.totals.orders, res.data.meta.shopId], [200, 0, shopB.id]);
  assert.equal((await u.a.get(`/reports/sales?from=${TODAY}&to=${FROM}`)).data.errors.from, "RANGE_INVALID");
  assert.equal((await u.a.get(`/reports/sales?from=2015-01-01&to=${TODAY}`)).data.errors.from, "RANGE_TOO_LONG");
  assert.equal((await u.a.get(`/reports/sales${q({ groupBy: "hour" })}`)).data.errors.groupBy, "GROUP_BY_INVALID");
  assert.equal((await u.a.get("/reports/sales?from=2026-02-30")).data.errors.from, "DATE_INVALID");
  assert.equal((await u.s.get(`/reports/sales${q({ shopId: 99999999 })}`)).status, 404);
  assert.equal((await u.a.get(`/reports/export/nope${q()}`)).status, 400);
});

test("bikri: sirf pakke orders (cancel / PENDING nahi), refund ghata; din-wise + mahine-wise; DB se mel", async () => {
  const orders = await saleOrders();
  const sum = (k) => money(orders.reduce((s, o) => s + Number(o[k]), 0));
  let res = await u.a.get(`/reports/sales${q()}`);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const t = res.data.totals;
  assert.equal(t.orders, 2);
  near(t.total, sum("grandTotal"), "total");
  near(t.taxable, sum("taxableTotal"), "taxable");
  near(t.gst, sum("gstTotal"), "gst");
  near(t.refunds, 100, "refunds");
  near(t.net, sum("grandTotal") - 100, "net");
  assert.equal(res.data.rows.length, 7); // 7 din, khaali din bhi
  assert.equal(res.data.rows.at(-1).period, TODAY);
  near(res.data.rows.at(-1).total, sum("grandTotal"), "aaj");
  res = await u.a.get(`/reports/sales${q({ groupBy: "month" })}`);
  near(res.data.rows.reduce((s, r) => s + r.total, 0), sum("grandTotal"), "mahine");
  // Range ke bahar -> kuch nahi
  res = await u.a.get(`/reports/sales?from=${addDays(TODAY, -30)}&to=${addDays(TODAY, -10)}`);
  assert.equal(res.data.totals.orders, 0);
});

test("product / category-wise: asli kharid ka daam; bina kharid wala pack alag (profit nahi)", async () => {
  const lines = await OrderItem.findAll({ where: { orderId: [ids.o1, ids.o2] } });
  const taxable = (pid) => money(lines.filter((l) => l.productId === pid).reduce((s, l) => s + Number(l.taxableAmount), 0));
  let res = await u.a.get(`/reports/products${q()}`);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const by = Object.fromEntries(res.data.rows.map((r) => [r.productId, r]));
  assert.deepEqual([by[ids.dap].quantity, by[ids.urea].quantity, by[ids.seed].quantity], [3, 5, 1]);
  near(by[ids.dap].revenue, taxable(ids.dap), "dap revenue");
  near(by[ids.dap].cogs, 3000, "dap cogs (3 x 1000)");
  near(by[ids.dap].profit, taxable(ids.dap) - 3000, "dap profit");
  near(by[ids.urea].cogs, 1000, "urea cogs (5 x 200)");
  assert.equal(by[ids.seed].profit, null);
  near(by[ids.seed].uncostedRevenue, taxable(ids.seed), "seed uncosted");
  near(res.data.totals.cogs, 4000, "total cogs");
  assert.equal((await u.a.get(`/reports/products${q({ sort: "quantity" })}`)).data.rows[0].productId, ids.urea);
  assert.deepEqual((await u.a.get(`/reports/products${q({ categoryId: ids.cat2 })}`)).data.rows.map((r) => r.productId), [ids.seed]);
  res = await u.a.get(`/reports/categories${q()}`);
  const fert = res.data.rows.find((r) => r.categoryId === ids.cat1);
  near(fert.revenue, taxable(ids.dap) + taxable(ids.urea), "fert revenue");
  assert.equal(fert.products, 2);
});

test("kharche: CRUD + validation; doosri shop ka nahi; mitaya hua report se bahar", async () => {
  let res = await u.a.post("/reports/expenses", { category: "RENT", amount: 1500, description: "Dukaan kiraya", expenseDate: addDays(TODAY, -2) });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  ids.rent = res.data.expense.id;
  assert.equal(res.data.expense.shopId, shopA.id);
  res = await u.a.post("/reports/expenses", { category: "SALARY", amount: "2,000", description: "Helper", method: "UPI" });
  assert.equal(res.status, 201);
  ids.salary = res.data.expense.id;
  ids.junk = (await u.a.post("/reports/expenses", { category: "OTHER", amount: 999, description: "Galat entry" })).data.expense.id;
  res = await u.a.post("/reports/expenses", { category: "FOOD", amount: -5, description: "" , expenseDate: addDays(TODAY, 3) });
  assert.deepEqual([res.data.errors.category, res.data.errors.amount, res.data.errors.description, res.data.errors.expenseDate], ["EXPENSE_CATEGORY_INVALID", "AMOUNT_INVALID", "DESCRIPTION_REQUIRED", "DATE_IN_FUTURE"]);
  assert.equal((await u.s.post("/reports/expenses", { category: "RENT", amount: 10, description: "x" })).data.code, "SHOP_REQUIRED");
  assert.equal((await u.c.post("/reports/expenses", { category: "RENT", amount: 10, description: "x" })).status, 403);
  assert.equal((await u.b.patch(`/reports/expenses/${ids.rent}`, { amount: 1 })).status, 404);
  assert.equal((await u.b.del(`/reports/expenses/${ids.rent}`)).status, 404);
  res = await u.a.patch(`/reports/expenses/${ids.rent}`, { amount: 1500.5 });
  assert.equal(res.data.expense.amount, 1500.5);
  await u.a.patch(`/reports/expenses/${ids.rent}`, { amount: 1500 });
  assert.equal((await u.a.del(`/reports/expenses/${ids.junk}`)).data.deleted, true);
  assert.ok(await Expense.findByPk(ids.junk, { paranoid: false })); // soft delete
  res = await u.a.get(`/reports/expenses/list?category=RENT`);
  assert.deepEqual([res.data.expenses.length, res.data.total], [1, 1500]);
  res = await u.a.get(`/reports/expenses${q()}`);
  assert.deepEqual([res.data.totals.amount, res.data.totals.count], [3500, 2]);
  assert.deepEqual(res.data.categories.map((c) => [c.category, c.amount]), [["SALARY", 2000], ["RENT", 1500]]);
});

test("profit & loss: bikri (GST ke bina) - refund - asli kharid ka daam - kharche; DB se mel", async () => {
  const orders = await saleOrders();
  const o1 = orders.find((o) => o.id === ids.o1);
  const revenue = money(orders.reduce((s, o) => s + Number(o.grandTotal) - Number(o.gstTotal), 0));
  const refundEx = (100 * (Number(o1.grandTotal) - Number(o1.gstTotal))) / Number(o1.grandTotal);
  const res = await u.a.get(`/reports/profit${q({ groupBy: "month" })}`);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const t = res.data.totals;
  near(t.revenue, revenue, "revenue");
  near(t.refunds, refundEx, "refund ex-gst");
  near(t.cogs, 4000, "cogs");
  near(t.grossProfit, revenue - refundEx - 4000, "gross");
  near(t.expenses, 3500, "expenses");
  near(t.netProfit, revenue - refundEx - 4000 - 3500, "net");
  assert.ok(t.uncostedRevenue > 0); // seed: kharid ka daam nahi
  assert.deepEqual(res.data.expensesByCategory.map((e) => e.category), ["SALARY", "RENT"]);
});

test("kharid: aaya maal (DB receipt value), supplier ko diya, supplier ka baaki", async () => {
  const receipts = await PurchaseReceipt.findAll({ where: { purchaseOrderId: ids.po } });
  const value = money(receipts.reduce((s, r) => s + Number(r.value), 0));
  const res = await u.a.get(`/reports/purchases${q()}`);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  near(res.data.totals.value, value, "received value");
  near(res.data.totals.taxable, 14000, "ex-gst (10x1000 + 20x200)");
  near(res.data.totals.paid, 5000, "paid");
  near(res.data.totals.payable, value - 5000, "payable");
  assert.deepEqual(res.data.suppliers.map((s) => s.name), ["Test Rep Supplier"]);
  assert.deepEqual(res.data.methods.map((m) => [m.method, m.amount]), [["cash", 5000]]);
});

test("stock: ginti inventory jaisi, keemat = maatra x kharid ka daam, kam / khatam list", async () => {
  await StockItem.update({ minStock: 50 }, { where: { shopId: shopA.id, variantId: ids.ureaV } });
  const res = await u.a.get("/reports/stock");
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const stock = await StockItem.findAll({ where: { shopId: shopA.id } });
  const qtyOf = (v) => Number(stock.find((s) => s.variantId === v).quantity);
  near(res.data.totals.value, qtyOf(ids.dapV) * 1000 + qtyOf(ids.ureaV) * 200, "stock value");
  assert.equal(res.data.totals.uncostedPacks, 1); // seed
  const invRes = (await u.a.get("/inventory/summary")).data;
  const inv = invRes.summary || invRes;
  assert.deepEqual([res.data.totals.lowStock, res.data.totals.outOfStock], [inv.lowStock, inv.outOfStock]);
  assert.ok(res.data.items.some((i) => i.variantId === ids.ureaV && i.status === "low"));
  // Super admin: sab shops (shop-wise) / ek shop wahi jo shop admin dekhe
  const all = await u.s.get("/reports/stock");
  assert.ok(all.data.shops.some((s) => s.shopId === shopA.id && Math.abs(s.value - res.data.totals.value) < 0.01));
  assert.equal((await u.s.get(`/reports/stock?shopId=${shopA.id}`)).data.totals.value, res.data.totals.value);
});

test("customers + udhar: khareed / diya / baaki DB se; udhar khata ke hisaab se + umar", async () => {
  const orders = await saleOrders();
  let res = await u.a.get(`/reports/customers${q()}`);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const me = res.data.rows.find((r) => r.customerId === ids.c);
  assert.equal(me.orders, 2);
  near(me.purchases, orders.reduce((s, o) => s + Number(o.grandTotal), 0), "purchases");
  near(me.paid, orders.reduce((s, o) => s + Number(o.amountPaid), 0), "paid");
  near(me.udharOutstanding, 800, "udhar");
  near(me.udharOverdue, 800, "overdue");
  assert.equal((await u.a.get(`/reports/customers${q({ search: "nobody" })}`)).data.rows.length, 0);

  res = await u.a.get("/reports/udhar");
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.deepEqual([res.data.totals.accounts, res.data.totals.outstanding, res.data.totals.overdue], [2, 1100, 800]);
  const aging = Object.fromEntries(res.data.aging.map((a) => [a.bucket, a.amount]));
  assert.deepEqual([aging.current, aging["31_60"], aging["90_plus"]], [300, 800, 0]);
  assert.equal(res.data.rows[0].name, "Ramesh Patil"); // sabse purana overdue pehle
});

test("payments: tareeke se (refund ghata), baaki wale orders (cancel nahi, PENDING samet) DB se", async () => {
  const o1 = await Order.findByPk(ids.o1);
  let res = await u.a.get(`/reports/payments${q()}`);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const m = Object.fromEntries(res.data.methods.map((x) => [x.method, x]));
  near(m.CASH.collected, o1.grandTotal, "cash");
  near(m.CASH.refunded, 100, "refund");
  near(m.UPI.collected, 500, "upi");
  near(res.data.totals.net, Number(o1.grandTotal) + 500 - 100, "net");
  const open = await Order.findAll({ where: { shopId: shopA.id, status: { [Op.ne]: "CANCELLED" } } });
  const due = money(open.reduce((s, o) => s + Math.max(0, Number(o.grandTotal) - Number(o.amountPaid)), 0));
  near(res.data.totals.pendingDue, due, "pending due");
  // o1: 100 refund ke baad payments module ke hisaab se 100 phir baaki; o2 aadha, o4 PENDING; o3 cancel nahi
  assert.deepEqual(res.data.pending.map((p) => p.id).sort(), [ids.o1, ids.o2, ids.o4].sort());
  near(res.data.pending.find((p) => p.id === ids.o1).due, 100, "o1 due after refund");
  assert.equal(res.data.pending.find((p) => p.id === ids.o4).status, "PENDING");
  res = await u.a.get(`/reports/payments${q({ method: "UPI" })}`);
  assert.deepEqual(res.data.methods.map((x) => x.method), ["UPI"]);
  assert.equal((await u.a.get(`/reports/payments${q({ method: "GOLD" })}`)).data.errors.method, "METHOD_INVALID");
});

test("delivery: maana / mana, pahuncha / fail, success %, samay, fail ki wajah", async () => {
  const res = await u.a.get(`/reports/delivery${q()}`);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const t = res.data.totals;
  assert.deepEqual([t.assigned, t.accepted, t.rejected, t.delivered, t.failed, t.successRate, t.acceptanceRate], [3, 2, 1, 1, 1, 50, 66.7]);
  assert.deepEqual([t.avgTotalMin, t.avgRideMin], [60, 40]);
  assert.deepEqual(res.data.rows.map((r) => [r.partnerId, r.name, r.delivered]), [[ids.dp, "Rep Partner", 1]]);
  assert.deepEqual(res.data.failureReasons, [{ reason: "WRONG_ADDRESS", count: 1 }]);
  assert.equal((await u.a.get(`/reports/delivery${q({ partnerId: 99999 })}`)).data.totals.assigned, 0);
});

test("overview: wahi aankde jo alag reports mein (dohraav nahi); super admin sab shops", async () => {
  const [ov, sales, profit, udhar] = await Promise.all([u.a.get(`/reports/overview${q()}`), u.a.get(`/reports/sales${q()}`), u.a.get(`/reports/profit${q()}`), u.a.get("/reports/udhar")]);
  assert.equal(ov.status, 200, JSON.stringify(ov.data));
  const k = ov.data.kpis;
  assert.equal(k.netSales, sales.data.totals.net);
  assert.equal(k.netProfit, profit.data.totals.netProfit);
  assert.equal(k.udharOutstanding, udhar.data.totals.outstanding);
  assert.equal(k.deliverySuccess, 50);
  assert.equal(ov.data.series.length, 7);
  assert.equal(ov.data.topProducts.length, 3);
  const all = await u.s.get(`/reports/overview${q()}`);
  assert.equal(all.status, 200, JSON.stringify(all.data));
  assert.ok(all.data.kpis.netSales >= k.netSales);
  assert.equal(all.data.meta.platform, true);
  assert.equal((await u.s.get(`/reports/overview${q({ shopId: shopA.id })}`)).data.kpis.netSales, k.netSales);
});

test("export: PDF + Excel (har report), shop admin doosri shop ka nahi", async () => {
  for (const report of ["overview", "sales", "products", "categories", "profit", "purchases", "expenses", "stock", "customers", "udhar", "payments", "delivery"]) {
    for (const format of ["pdf", "xlsx"]) {
      const res = await fetch(`${srv.base}/reports/export/${report}${q({ format })}`, { headers: { cookie: u.a.cookie } });
      assert.equal(res.status, 200, `${report} ${format}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (format === "pdf") {
        assert.equal(res.headers.get("content-type"), "application/pdf");
        assert.equal(buf.subarray(0, 4).toString(), "%PDF");
      } else {
        assert.match(res.headers.get("content-type"), /spreadsheetml/);
        assert.equal(buf.subarray(0, 2).toString(), "PK");
        assert.match(res.headers.get("content-disposition"), new RegExp(`attachment; filename="agriquick-${report}-`));
      }
    }
  }
  const res = await fetch(`${srv.base}/reports/export/sales${q({ format: "xlsx", shopId: shopA.id })}`, { headers: { cookie: u.b.cookie } });
  assert.equal(res.status, 403);
  assert.equal((await fetch(`${srv.base}/reports/export/sales${q({ format: "csv" })}`, { headers: { cookie: u.a.cookie } })).status, 400);
});
