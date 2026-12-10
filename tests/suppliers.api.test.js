// Supplier Management (/api/suppliers) - asli server + asli database.
// Khata (ledger) recordSupplierTransaction() se, jaise aage purchases module karega.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { DOMAIN, cleanup, startServer, sequelize, Shop, createUserWithRole } from "./helpers.js";
import { recordSupplierTransaction } from "../src/modules/suppliers/index.js";

let srv;
let api;
let login;
let shopA;
let shopB;
let s; // SUPER_ADMIN
let a; // SHOP_ADMIN shop A
const ids = {};

const as = (cookie) => ({
  get: (path) => api(path, { cookie }),
  post: (path, body) => api(path, { method: "POST", cookie, body }),
  patch: (path, body) => api(path, { method: "PATCH", cookie, body }),
  del: (path) => api(path, { method: "DELETE", cookie }),
});

const VALID = {
  name: "Ramesh Agro Traders",
  contactPerson: "Ramesh Patil",
  phone: "98220 45190",
  email: "Ramesh@Agro.com",
  address: "Market Yard, Gala 12",
  city: "Pune",
  state: "Maharashtra",
  pincode: "411037",
  gstNumber: "29testa1234t1z5",
  notes: "Har mahine ki 5 tareekh ko payment",
  openingBalance: "12,500.50",
};

before(async () => {
  await cleanup();
  srv = await startServer(5088);
  ({ api, login } = srv);
  shopA = await Shop.create({ name: "Test Shop Sup A", slug: "test-shop-sup-a" });
  shopB = await Shop.create({ name: "Test Shop Sup B", slug: "test-shop-sup-b" });
  await createUserWithRole(`super${DOMAIN}`, "SUPER_ADMIN");
  await createUserWithRole(`admin${DOMAIN}`, "SHOP_ADMIN", shopA.id);
  s = as((await login(`super${DOMAIN}`)).cookie);
  a = as((await login(`admin${DOMAIN}`)).cookie);
});

after(async () => {
  srv?.stop();
  await cleanup();
  await sequelize.close();
});

test("pahunch: bina login 401; customer/delivery 403", async () => {
  assert.equal((await api("/suppliers")).status, 401);
  const cust = as((await login(`cust${DOMAIN}`)).cookie);
  assert.equal((await cust.get("/suppliers")).status, 403);
  await createUserWithRole(`dp${DOMAIN}`, "DELIVERY_PARTNER", shopA.id);
  const dp = as((await login(`dp${DOMAIN}`)).cookie);
  assert.equal((await dp.post("/suppliers", VALID)).status, 403);
});

test("banana: validation, saaf values, opening balance, shop zaroori (platform)", async () => {
  let res = await a.post("/suppliers", { name: "", phone: "", email: "galat", pincode: "0123", gstNumber: "ABC", openingBalance: "-5", notes: "x".repeat(1001) });
  assert.equal(res.status, 400);
  assert.deepEqual(res.data.errors, {
    name: "SUPPLIER_NAME_REQUIRED",
    phone: "PHONE_REQUIRED",
    email: "EMAIL_INVALID",
    pincode: "PINCODE_INVALID",
    gstNumber: "GST_INVALID",
    notes: "NOTES_TOO_LONG",
    openingBalance: "OPENING_BALANCE_INVALID",
  });

  // Shop admin: shopId bheja to bhi apni shop
  res = await a.post("/suppliers", { ...VALID, shopId: shopB.id });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  const sup = res.data.supplier;
  assert.equal(sup.shopId, shopA.id);
  assert.equal(sup.phone, "+919822045190");
  assert.equal(sup.email, "ramesh@agro.com");
  assert.equal(sup.gstNumber, "29TESTA1234T1Z5");
  assert.equal(sup.status, "active");
  assert.equal(sup.balance.openingBalance, 12500.5);
  assert.equal(sup.balance.outstanding, 12500.5);
  ids.ramesh = sup.id;

  // Platform admin: shop chunni zaroori
  res = await s.post("/suppliers", { name: "Test Koi", phone: "9876543210" });
  assert.equal(res.data.code, "SHOP_REQUIRED");
  res = await s.post("/suppliers", { name: "Test Koi", phone: "9876543210", shopId: 99999999 });
  assert.equal(res.data.code, "SHOP_NOT_FOUND");
  res = await s.post("/suppliers", { name: "Shop B Supplier", phone: 9876543210, openingBalance: 0, shopId: shopB.id });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  ids.bOnly = res.data.supplier.id;
});

test("dohraav: ek shop mein ek naam / ek GST; doosri shop mein chalega", async () => {
  let res = await a.post("/suppliers", { ...VALID, gstNumber: "" , name: "ramesh AGRO traders" });
  assert.equal(res.status, 409);
  assert.equal(res.data.code, "SUPPLIER_EXISTS");
  res = await a.post("/suppliers", { ...VALID, name: "Doosra Supplier" });
  assert.equal(res.data.code, "SUPPLIER_GST_TAKEN");
  res = await s.post("/suppliers", { ...VALID, shopId: shopB.id });
  assert.equal(res.status, 201, "shop B mein same naam/GST chalega");
});

test("shop admin: sirf apni shop ke; doosri shop ka 404", async () => {
  const list = await a.get("/suppliers?limit=100");
  assert.ok(list.data.suppliers.length >= 1);
  assert.ok(list.data.suppliers.every((x) => x.shopId === shopA.id));
  assert.equal((await a.get(`/suppliers/${ids.bOnly}`)).status, 404);
  assert.equal((await a.patch(`/suppliers/${ids.bOnly}`, { notes: "hack" })).status, 404);
  assert.equal((await a.patch(`/suppliers/${ids.bOnly}/status`, { status: "inactive" })).status, 404);
  assert.equal((await a.get(`/suppliers/${ids.bOnly}/transactions`)).status, 404);

  const all = await s.get(`/suppliers?shopId=${shopB.id}`);
  assert.ok(all.data.suppliers.every((x) => x.shopId === shopB.id) && all.data.suppliers.length === 2);
});

test("update + band karna (delete nahi)", async () => {
  let res = await a.patch(`/suppliers/${ids.ramesh}`, { contactPerson: "Suresh Patil", email: "", openingBalance: "" });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.supplier.contactPerson, "Suresh Patil");
  assert.equal(res.data.supplier.email, null);
  assert.equal(res.data.supplier.balance.openingBalance, 0);
  assert.equal((await a.patch(`/suppliers/${ids.ramesh}`, { phone: "" })).data.code, "PHONE_REQUIRED");
  assert.equal((await a.patch(`/suppliers/${ids.ramesh}`, {})).data.code, "UPDATE_EMPTY");
  // Apna hi naam (sirf case badla) chalega
  assert.equal((await a.patch(`/suppliers/${ids.ramesh}`, { name: "RAMESH Agro Traders" })).status, 200);

  res = await a.patch(`/suppliers/${ids.ramesh}/status`, { status: "inactive" });
  assert.equal(res.data.supplier.status, "inactive");
  assert.equal((await a.del(`/suppliers/${ids.ramesh}`)).status, 404, "delete ka route hi nahi");
  await a.patch(`/suppliers/${ids.ramesh}/status`, { status: "active" });
  await a.patch(`/suppliers/${ids.ramesh}`, { openingBalance: 1000 });
});

test("khata: kharid/payment/return/adjustment -> outstanding; history; filters", async () => {
  await recordSupplierTransaction({ supplierId: ids.ramesh, type: "purchase", amount: 25000, referenceType: "purchase_order", referenceId: 1, referenceNo: "PO-0001", entryDate: "2026-11-01" });
  await recordSupplierTransaction({ supplierId: ids.ramesh, type: "purchase", amount: "4999.75", referenceNo: "PO-0002", entryDate: "2026-11-20" });
  await recordSupplierTransaction({ supplierId: ids.ramesh, type: "payment", amount: 20000, referenceNo: "UPI-88", entryDate: "2026-11-25" });
  await recordSupplierTransaction({ supplierId: ids.ramesh, type: "return", amount: 1500, entryDate: "2026-11-26" });
  await recordSupplierTransaction({ supplierId: ids.ramesh, type: "adjustment", amount: -499.75, note: "Discount", entryDate: "2026-11-27" });

  let res = await a.get(`/suppliers/${ids.ramesh}`);
  const b = res.data.supplier.balance;
  assert.equal(b.totalPurchases, 29999.75);
  assert.equal(b.totalPayments, 20000);
  assert.equal(b.totalReturns, 1500);
  assert.equal(b.totalAdjustments, -499.75);
  assert.equal(b.outstanding, 9000); // 1000 + 29999.75 - 20000 - 1500 - 499.75
  assert.equal(b.lastPurchaseDate, "2026-11-20");

  res = await a.get(`/suppliers/${ids.ramesh}/transactions?limit=2`);
  assert.equal(res.data.transactions.length, 2);
  assert.equal(res.data.pagination.total, 5);
  assert.equal(res.data.transactions[0].entryDate, "2026-11-27", "nayi pehle");
  res = await a.get(`/suppliers/${ids.ramesh}/transactions?type=purchase`);
  assert.deepEqual(res.data.transactions.map((t) => t.referenceNo), ["PO-0002", "PO-0001"]);
  assert.equal((await a.get(`/suppliers/${ids.ramesh}/transactions?type=pink`)).data.code, "TRANSACTION_TYPE_INVALID");

  // Sirf jinka baaki hai
  res = await s.get(`/suppliers?outstanding=true&shopId=${shopA.id}`);
  assert.ok(res.data.suppliers.some((x) => x.id === ids.ramesh));
  res = await s.get(`/suppliers?outstanding=true&shopId=${shopB.id}`);
  assert.ok(res.data.suppliers.every((x) => x.balance.outstanding > 0));

  // Niyam: galat amount, band supplier se kharid nahi
  await assert.rejects(recordSupplierTransaction({ supplierId: ids.ramesh, type: "payment", amount: -5 }), { code: "AMOUNT_INVALID" });
  await assert.rejects(recordSupplierTransaction({ supplierId: ids.ramesh, type: "pink", amount: 5 }), { code: "TRANSACTION_TYPE_INVALID" });
  await a.patch(`/suppliers/${ids.ramesh}/status`, { status: "inactive" });
  await assert.rejects(recordSupplierTransaction({ supplierId: ids.ramesh, type: "purchase", amount: 5 }), { code: "SUPPLIER_INACTIVE" });
  await recordSupplierTransaction({ supplierId: ids.ramesh, type: "payment", amount: 9000 }); // band ko bhi payment ho sakti hai
  res = await a.get(`/suppliers/${ids.ramesh}`);
  assert.equal(res.data.supplier.balance.outstanding, 0);
});

test("list: search, status, pagination", async () => {
  let res = await a.get("/suppliers?search=suresh");
  assert.deepEqual(res.data.suppliers.map((x) => x.id), [ids.ramesh], "contact person se khoj");
  res = await a.get("/suppliers?search=29TESTA");
  assert.equal(res.data.suppliers.length, 1, "GST se khoj");
  res = await a.get("/suppliers?status=inactive");
  assert.ok(res.data.suppliers.every((x) => x.status === "inactive"));
  res = await s.get("/suppliers?limit=1&page=2");
  assert.equal(res.data.suppliers.length, 1);
  assert.equal((await s.get("/suppliers?status=pink")).data.code, "STATUS_INVALID");
  assert.equal((await s.get("/suppliers?outstanding=maybe")).data.code, "FILTER_INVALID");
});
