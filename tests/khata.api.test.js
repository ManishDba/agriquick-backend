// Khata / Udhar (/api/khata) - asli server + asli database.
// Khata kholna, udhar / payment / adjustment / ulti entry, FIFO due + overdue, advance, duplicate se bachav,
// order UDHAAR (payments) se apne aap entry + refund, milaan (reconciliation), statement PDF, pahunch.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { DOMAIN, cleanup, startServer, sequelize, Shop, Category, createUserWithRole } from "./helpers.js";
import { Product, ProductVariant } from "../src/modules/products/models/index.js";
import { StockItem } from "../src/modules/inventory/models/index.js";
import { KhataEntry } from "../src/modules/khata/models/index.js";
import { Payment } from "../src/modules/payments/models/index.js";
import { todayInIndia } from "../src/modules/invoices/services/invoiceMath.js";
import { addDays } from "../src/modules/khata/services/khataMath.js";

let srv;
let api;
let login;
let shopA;
let shopB;
let variantId;
const u = {};
const ids = {};
let seq = 0;
const TODAY = todayInIndia();
const rid = () => `test-khata-${Date.now()}-${++seq}`;

const as = (cookie) => ({
  cookie,
  get: (path) => api(path, { cookie }),
  post: (path, body) => api(path, { method: "POST", cookie, body }),
  patch: (path, body) => api(path, { method: "PATCH", cookie, body }),
});
const bal = async (who, id) => (await who.get(`/khata/accounts/${id}`)).data.account.balance;
const entry = (who, id, body) => who.post(`/khata/accounts/${id}/entries`, { requestId: rid(), ...body });

before(async () => {
  await cleanup();
  srv = await startServer(5080, { PAYMENT_GATEWAY: "mock" });
  ({ api, login } = srv);
  shopA = await Shop.create({ name: "Test Shop Khata A", slug: "test-shop-khata-a", city: "Pune", state: "Maharashtra", phone: "+919822011400" });
  shopB = await Shop.create({ name: "Test Shop Khata B", slug: "test-shop-khata-b" });
  const cat = await Category.create({ name: "Test Khata Cat", slug: "test-khata-cat" });
  const p = await Product.create({ name: "Test Khata Urea", slug: "test-khata-urea", categoryId: cat.id, unit: "kg", gstRate: 5, shopId: shopA.id });
  variantId = (await ProductVariant.create({ productId: p.id, shopId: shopA.id, packSize: 45, sku: "TESTKHATA-45", sellingPrice: 300 })).id;
  await StockItem.create({ shopId: shopA.id, productId: p.id, variantId, quantity: 100 });

  await createUserWithRole(`cust${DOMAIN}`, "CUSTOMER", shopA.id, { name: "Ramesh", phone: "+919822045190" });
  await createUserWithRole(`cust2${DOMAIN}`, "CUSTOMER", shopA.id, { name: "Suresh" });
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

test("pahunch: bina login 401; delivery 403; customer khata khol / entry nahi kar sakta; platform ko shop chahiye", async () => {
  assert.equal((await api("/khata/accounts")).status, 401);
  assert.equal((await u.dp.get("/khata/accounts")).status, 403);
  assert.equal((await u.c.post("/khata/accounts", { name: "X" })).status, 403);
  assert.equal((await u.s.post("/khata/accounts", { name: "Platform Test" })).data.code, "SHOP_REQUIRED");
  assert.equal((await u.c.get("/khata/accounts")).data.accounts.length, 0);
});

test("khata kholna: validation, purana baaki (overdue), mobile se app customer juda, mobile dohraav nahi", async () => {
  let res = await u.a.post("/khata/accounts", { name: "R", phone: "123", creditDays: 400, openingBalance: "abc" });
  assert.equal(res.status, 400);
  assert.deepEqual(res.data.errors, { name: "NAME_INVALID", phone: "PHONE_INVALID", creditDays: "CREDIT_DAYS_INVALID", openingBalance: "AMOUNT_INVALID" });

  const opened = addDays(TODAY, -40);
  res = await u.a.post("/khata/accounts", { name: "Ramesh Kulkarni", phone: "98220 45190", village: "Wagholi", creditDays: 15, openingBalance: "1000", openingDate: opened });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  const acc = res.data.account;
  ids.ramesh = acc.id;
  assert.equal(acc.phone, "+919822045190");
  assert.ok(acc.customer?.id, "app customer se juda");
  assert.deepEqual([acc.balance.balance, acc.balance.outstanding, acc.balance.overdue, acc.balance.overdueSince, acc.balance.overdueDays, acc.balance.status], [1000, 1000, 1000, addDays(opened, 15), 25, "overdue"]);
  assert.equal((await u.a.post("/khata/accounts", { name: "Doosra", phone: "+919822045190" })).data.code, "KHATA_PHONE_EXISTS");

  res = await u.a.post("/khata/accounts", { name: "Dattatray More", village: "Uruli", openingBalance: "-500" });
  assert.deepEqual([res.data.account.balance.advance, res.data.account.balance.status, res.data.account.creditDays], [500, "advance", 30]);
  ids.datta = res.data.account.id;
  // Customer apna khata dekhta hai (sirf apna)
  assert.deepEqual((await u.c.get("/khata/accounts")).data.accounts.map((a) => a.id), [ids.ramesh]);
  assert.equal((await u.c.get(`/khata/accounts/${ids.datta}`)).status, 404);
  assert.equal((await u.b.get(`/khata/accounts/${ids.ramesh}`)).status, 404);
});

test("udhar + payment (FIFO): purana overdue pehle chukta; dobara submit = ek entry; reference ke niyam", async () => {
  let res = await entry(u.a, ids.ramesh, { kind: "udhar", amount: 2000, description: "DAP 2 bori" });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  assert.equal(res.data.entry.dueDate, addDays(TODAY, 15)); // khata ke 15 din
  assert.deepEqual([res.data.account.balance.balance, res.data.account.balance.overdue], [3000, 1000]);
  assert.equal((await entry(u.a, ids.ramesh, { kind: "udhar", amount: 10 })).data.errors.description, "DESCRIPTION_REQUIRED");
  assert.equal((await entry(u.a, ids.ramesh, { kind: "udhar", amount: 10, description: "x y", entryDate: TODAY, dueDate: addDays(TODAY, -1) })).data.code, "DUE_DATE_BEFORE_ENTRY");

  const body = { requestId: rid(), kind: "payment", amount: "1500", method: "CASH" };
  res = await u.a.post(`/khata/accounts/${ids.ramesh}/entries`, body);
  assert.equal(res.status, 201);
  assert.deepEqual([res.data.account.balance.outstanding, res.data.account.balance.overdue, res.data.account.balance.status], [1500, 0, "due"]);
  const again = await u.a.post(`/khata/accounts/${ids.ramesh}/entries`, body);
  assert.deepEqual([again.status, again.data.duplicate, again.data.entry.id], [200, true, res.data.entry.id]);
  assert.equal((await bal(u.a, ids.ramesh)).balance, 1500);

  assert.equal((await entry(u.a, ids.ramesh, { kind: "payment", amount: 10, method: "UPI" })).data.errors.transactionId, "TRANSACTION_ID_REQUIRED");
  assert.equal((await entry(u.a, ids.ramesh, { kind: "payment", amount: 10, method: "CARD", transactionId: "4111111111111111" })).data.errors.transactionId, "CARD_NUMBER_NOT_ALLOWED");
  assert.equal((await entry(u.a, ids.ramesh, { kind: "payment", amount: 500, method: "UPI", transactionId: "UPIKH0001" })).status, 201);
  assert.equal((await entry(u.a, ids.ramesh, { kind: "payment", amount: 5, method: "UPI", transactionId: "UPIKH0001" })).data.code, "DUPLICATE_TRANSACTION");
  assert.equal((await u.c.post(`/khata/accounts/${ids.ramesh}/entries`, { requestId: rid(), kind: "payment", amount: 1, method: "CASH" })).status, 403);
});

test("advance + adjustment: zyada jama -> advance; agla udhar advance se; adjustment ki wajah zaroori", async () => {
  let res = await entry(u.a, ids.ramesh, { kind: "payment", amount: 1500, method: "CASH" }); // baaki 1000 -> advance 500
  assert.deepEqual([res.data.account.balance.balance, res.data.account.balance.advance, res.data.account.balance.status], [-500, 500, "advance"]);
  res = await entry(u.a, ids.ramesh, { kind: "udhar", amount: 300, description: "Beej" });
  assert.deepEqual([res.data.account.balance.advance, res.data.account.balance.outstanding], [200, 0]);
  assert.equal((await entry(u.a, ids.ramesh, { kind: "adjustment", amount: 200, direction: "debit" })).data.errors.description, "REASON_REQUIRED");
  assert.equal((await entry(u.a, ids.ramesh, { kind: "adjustment", amount: 200, direction: "up", description: "abc" })).data.errors.direction, "DIRECTION_INVALID");
  res = await entry(u.a, ids.ramesh, { kind: "adjustment", amount: 200, direction: "debit", description: "Galat jama sudhar" });
  assert.deepEqual([res.data.account.balance.balance, res.data.account.balance.status], [0, "clear"]);
});

test("ek saath 5 payment (alag requestId) sab judte; wahi requestId 4 baar ek saath = ek entry", async () => {
  await entry(u.a, ids.datta, { kind: "udhar", amount: 1000, description: "Khad" }); // advance 500 -> baaki 500
  const results = await Promise.all([1, 2, 3, 4, 5].map(() => entry(u.a, ids.datta, { kind: "payment", amount: 100, method: "CASH" })));
  assert.deepEqual(results.map((r) => r.status), [201, 201, 201, 201, 201]);
  assert.equal((await bal(u.a, ids.datta)).balance, 0);
  const body = { requestId: rid(), kind: "udhar", amount: 50, description: "Ek baar" };
  const same = await Promise.all([1, 2, 3, 4].map(() => u.a.post(`/khata/accounts/${ids.datta}/entries`, body)));
  assert.equal(new Set(same.map((r) => r.data.entry?.id)).size, 1);
  assert.equal(await KhataEntry.count({ where: { sourceKey: `req:${body.requestId}` } }), 1);
  assert.equal((await bal(u.a, ids.datta)).balance, 50);
});

test("ledger: running balance, period ka shuru / aakhri balance; ulti entry (ek baar, wajah ke saath)", async () => {
  let res = await u.a.get(`/khata/accounts/${ids.ramesh}/entries`);
  assert.equal(res.status, 200);
  const list = res.data.entries; // naya pehle
  assert.equal(list[0].balance, 0);
  assert.equal(list.at(-1).kind, "opening");
  assert.equal(list.at(-1).balance, 1000);
  assert.deepEqual([res.data.period.openingBalance, res.data.period.debit, res.data.period.credit, res.data.period.closingBalance], [0, 3500, 3500, 0]);
  res = await u.a.get(`/khata/accounts/${ids.ramesh}/entries?from=${TODAY}`);
  assert.equal(res.data.period.openingBalance, 1000); // aaj se pehle sirf opening
  assert.equal((await u.a.get(`/khata/accounts/${ids.ramesh}/entries?from=${TODAY}&to=${addDays(TODAY, -1)}`)).data.errors.to, "DATE_RANGE_INVALID");

  const cash = list.find((e) => e.kind === "payment" && e.method === "CASH" && e.amount === 1500);
  assert.equal((await u.a.post(`/khata/entries/${cash.id}/reverse`, {})).data.errors.reason, "REASON_REQUIRED");
  res = await u.a.post(`/khata/entries/${cash.id}/reverse`, { reason: "Do baar likha gaya" });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  assert.deepEqual([res.data.entry.kind, res.data.entry.type, res.data.entry.amount, res.data.entry.reversalOf.id], ["reversal", "debit", 1500, cash.id]);
  assert.equal(res.data.account.balance.balance, 1500);
  assert.equal((await u.a.post(`/khata/entries/${cash.id}/reverse`, { reason: "Phir se" })).data.code, "KHATA_ALREADY_REVERSED");
  assert.equal((await u.a.post(`/khata/entries/${res.data.entry.id}/reverse`, { reason: "Ulta ulta" })).data.code, "KHATA_REVERSAL_LOCKED");
  assert.equal((await u.b.post(`/khata/entries/${cash.id}/reverse`, { reason: "Doosri shop" })).status, 404);
  const after = (await u.a.get(`/khata/accounts/${ids.ramesh}/entries`)).data.entries;
  assert.equal(after.find((e) => e.id === cash.id).reversed, true);
  // Wapas saaf
  await entry(u.a, ids.ramesh, { kind: "payment", amount: 1500, method: "CASH" });
});

test("order UDHAAR (payments) -> khata udhar apne aap; dobara nahi; refund -> wapas; milaan (reconciliation)", async () => {
  await u.c.post("/cart/items", { variantId, quantity: 3 });
  const o = (await u.c.post("/orders", { requestId: rid(), fulfillment: "pickup", billingAddress: { name: "Ramesh Kulkarni", phone: "9822045190", address: "Wagholi", city: "Wagholi", state: "Maharashtra", pincode: "412207" } })).data.order;
  const payBody = { orderId: o.id, method: "UDHAAR", amount: 900, requestId: rid() };
  const pay = await u.a.post("/payments", payBody);
  assert.equal(pay.status, 201, JSON.stringify(pay.data));
  assert.equal((await u.a.post("/payments", payBody)).data.duplicate, true); // payments mein dobara -> khata mein bhi nahi

  let ledger = (await u.c.get(`/khata/accounts/${ids.ramesh}/entries`)).data.entries; // customer khud dekhta hai
  const fromOrder = ledger.filter((e) => e.order?.id === o.id);
  assert.equal(fromOrder.length, 1);
  assert.deepEqual([fromOrder[0].kind, fromOrder[0].amount, fromOrder[0].dueDate], ["udhar", 900, addDays(TODAY, 15)]);
  assert.equal((await bal(u.a, ids.ramesh)).balance, 900);
  assert.equal((await u.a.post(`/khata/entries/${fromOrder[0].id}/reverse`, { reason: "Galat" })).data.code, "KHATA_ENTRY_FROM_ORDER");

  // Cash payment khata mein nahi jata; UDHAAR refund -> udhar wapas
  const refund = await u.a.post(`/payments/${pay.data.payment.id}/refund`, { amount: 300, reason: "Ek bori wapas" });
  assert.equal(refund.status, 201, JSON.stringify(refund.data));
  assert.equal((await bal(u.a, ids.ramesh)).balance, 600);
  ledger = (await u.a.get(`/khata/accounts/${ids.ramesh}/entries`)).data.entries;
  assert.deepEqual(ledger.filter((e) => e.order?.id === o.id).map((e) => [e.kind, e.type, e.amount]).sort(), [["reversal", "credit", 300], ["udhar", "debit", 900]]);

  // Milaan: khata mein order wali entries == payments mein UDHAAR payments - refunds
  const fromPayments = await Payment.findAll({ where: { orderId: o.id, method: "UDHAAR", status: "SUCCESS" } });
  const paymentsNet = fromPayments.reduce((s, p) => s + (p.type === "payment" ? 1 : -1) * Number(p.amount), 0);
  const khataNet = (await KhataEntry.findAll({ where: { orderId: o.id } })).reduce((s, e) => s + (e.type === "debit" ? 1 : -1) * Number(e.amount), 0);
  assert.equal(khataNet, paymentsNet);
  assert.equal((await u.c.get(`/orders/${o.id}`)).data.order.paymentStatus, "PARTIALLY_PAID");

  // Bina khate wala customer: order par UDHAAR -> naya khata (order ke naam se)
  await u.c2.post("/cart/items", { variantId, quantity: 1 });
  const o2 = (await u.c2.post("/orders", { requestId: rid(), fulfillment: "pickup", billingAddress: { name: "Suresh Patil", phone: "9822099999", address: "Uruli", city: "Uruli", state: "Maharashtra", pincode: "412202" } })).data.order;
  await u.a.post("/payments", { orderId: o2.id, method: "UDHAAR", amount: 300 });
  const mine = (await u.c2.get("/khata/accounts")).data.accounts;
  assert.deepEqual(mine.map((a) => [a.name, a.phone, a.village, a.balance.balance]), [["Suresh Patil", "+919822099999", "Uruli", 300]]);
  ids.suresh = mine[0].id;
});

test("dashboard: jod hamesha accounts ke jod jaisa; aaj ki wasooli; mahine ka udhar vs wasooli; sabse zyada baaki", async () => {
  const res = await u.a.get("/khata/summary");
  assert.equal(res.status, 200);
  const s = res.data.summary;
  const all = (await u.a.get("/khata/accounts?limit=100")).data.accounts;
  const sum = (k) => Math.round(all.reduce((t, a) => t + a.balance[k], 0) * 100) / 100;
  assert.deepEqual([s.totals.outstanding, s.totals.advance, s.totals.overdue, s.totals.udhar, s.totals.received], [sum("outstanding"), sum("advance"), sum("overdue"), sum("totalDebit"), sum("totalCredit")]);
  assert.equal(Math.round((s.totals.udhar - s.totals.received) * 100), Math.round((s.totals.outstanding - s.totals.advance) * 100));
  assert.deepEqual(s.counts, { accounts: 3, due: 3, overdue: 0, advance: 0 });
  assert.equal(s.monthly.length, 6);
  assert.equal(s.monthly.at(-1).month, TODAY.slice(0, 7));
  assert.ok(s.today.count >= 9);
  assert.deepEqual(s.topOutstanding.map((t) => t.id), [ids.ramesh, ids.suresh, ids.datta]);
  // List: filter + sort + gaon
  assert.deepEqual((await u.a.get("/khata/accounts?filter=clear")).data.accounts, []);
  assert.deepEqual((await u.a.get("/khata/accounts?village=wagholi")).data.accounts.map((a) => a.id), [ids.ramesh]);
  assert.deepEqual((await u.a.get("/khata/accounts?sort=name_asc")).data.accounts.map((a) => a.name), ["Dattatray More", "Ramesh Kulkarni", "Suresh Patil"]);
  assert.ok((await u.a.get("/khata/accounts")).data.villages.includes("Uruli"));
  assert.equal((await u.b.get("/khata/summary")).data.summary.counts.accounts, 0);
  // Customer ka apna dashboard
  assert.equal((await u.c.get("/khata/summary")).data.summary.counts.accounts, 1);
});

test("khata band (inactive): naya udhar nahi, payment chalega; statement PDF (customer apna)", async () => {
  await u.a.patch(`/khata/accounts/${ids.datta}`, { status: "inactive" });
  assert.equal((await entry(u.a, ids.datta, { kind: "udhar", amount: 10, description: "Naya" })).data.code, "KHATA_INACTIVE");
  assert.equal((await entry(u.a, ids.datta, { kind: "payment", amount: 50, method: "CASH" })).status, 201);
  assert.equal((await u.a.patch(`/khata/accounts/${ids.datta}`, {})).data.errors.body, "UPDATE_EMPTY");

  const pdf = async (cookie, path) => {
    const res = await fetch(`${srv.base}${path}`, { headers: { cookie } });
    return { status: res.status, type: res.headers.get("content-type"), disposition: res.headers.get("content-disposition"), buf: Buffer.from(await res.arrayBuffer()) };
  };
  let res = await pdf(u.c.cookie, `/khata/accounts/${ids.ramesh}/statement?download=1`);
  assert.equal(res.status, 200);
  assert.equal(res.type, "application/pdf");
  assert.match(res.disposition, /^attachment; filename="khata-\d+-\d{8}\.pdf"$/);
  assert.equal(res.buf.subarray(0, 5).toString(), "%PDF-");
  assert.ok(res.buf.toString("latin1").includes("(Khata statement Ramesh Kulkarni)"));
  res = await pdf(u.a.cookie, `/khata/accounts/${ids.ramesh}/statement?from=${TODAY}&to=${TODAY}`);
  assert.equal(res.status, 200);
  assert.equal((await pdf(u.c2.cookie, `/khata/accounts/${ids.ramesh}/statement`)).status, 404);
});

test("khata kholne ka dropdown: shop ke app customers (khoj, pehle se khata), chuna customer juda; galat / dohraav nahi", async () => {
  const ganesh = await createUserWithRole(`cust4${DOMAIN}`, "CUSTOMER", shopA.id, { name: "Ganesh Pawar", phone: "+919822077777" });
  const other = await createUserWithRole(`cust5${DOMAIN}`, "CUSTOMER", shopB.id, { name: "Ganesh Doosri Shop" });
  const admin = (await u.a.get("/auth/me")).data.user;

  let res = await u.a.get("/khata/customers?search=ganesh");
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.deepEqual(res.data.customers.map((c) => [c.id, c.name, c.phone, c.accountId]), [[ganesh.id, "Ganesh Pawar", "+919822077777", null]]);
  res = await u.a.get("/khata/customers");
  const byName = Object.fromEntries(res.data.customers.map((c) => [c.name, c]));
  assert.equal(byName.Ramesh.accountId, ids.ramesh); // khata pehle se
  assert.equal(byName.Suresh.accountId, ids.suresh);
  assert.equal(byName.Suresh.village, "Uruli"); // pichhle order se
  assert.ok(!res.data.customers.some((c) => c.id === other.id || c.id === admin.id)); // doosri shop / staff nahi
  assert.equal((await u.b.get("/khata/customers?search=ganesh")).data.customers.length, 1); // shop B ko apna wala
  assert.equal((await u.c.get("/khata/customers")).status, 403);
  assert.equal((await u.s.get("/khata/customers")).data.code, "SHOP_REQUIRED");
  assert.equal((await u.s.get(`/khata/customers?shopId=${shopA.id}&search=ganesh`)).data.customers[0].id, ganesh.id);

  assert.equal((await u.a.post("/khata/accounts", { name: "Ramesh", customerId: byName.Ramesh.id })).data.code, "KHATA_CUSTOMER_EXISTS");
  assert.equal((await u.a.post("/khata/accounts", { name: "Galat", customerId: other.id })).data.errors.customerId, "CUSTOMER_INVALID");
  assert.equal((await u.a.post("/khata/accounts", { name: "Staff", customerId: admin.id })).data.errors.customerId, "CUSTOMER_INVALID");
  assert.equal((await u.a.post("/khata/accounts", { name: "X Y", customerId: "abc" })).data.errors.customerId, "CUSTOMER_INVALID");
  res = await u.a.post("/khata/accounts", { name: "Ganesh Pawar", phone: "+919822077777", village: "Lonikand", customerId: ganesh.id });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  assert.equal(res.data.account.customer.id, ganesh.id);
  assert.equal((await u.a.get("/khata/customers?search=ganesh")).data.customers[0].accountId, res.data.account.id);
});
