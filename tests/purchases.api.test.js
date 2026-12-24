// Stock Purchase & Receiving (/api/purchases) - asli server + asli database.
// Maal aane par stock (inventory) aur supplier khata dono jaanche jaate hain.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { DOMAIN, cleanup, startServer, sequelize, Shop, Category, Supplier, createUserWithRole } from "./helpers.js";
import { Product, ProductVariant } from "../src/modules/products/models/index.js";
import { StockMovement } from "../src/modules/inventory/models/index.js";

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
});

const variant = async (name, shopId, pack, price) => {
  const p = await Product.create({ name, slug: name.toLowerCase().replace(/\s+/g, "-"), categoryId: ids.cat, unit: "kg", gstRate: 5, shopId });
  return ProductVariant.create({ productId: p.id, shopId, packSize: pack, sku: `${name.replace(/\W/g, "").toUpperCase()}-${pack}`, sellingPrice: price * 1.2, purchasePrice: price });
};

const stockOf = async (cookie, variantId) => (await api(`/inventory/stock/${variantId}`, { cookie })).data.item;

before(async () => {
  await cleanup();
  srv = await startServer(5085);
  ({ api, login } = srv);
  shopA = await Shop.create({ name: "Test Shop Pur A", slug: "test-shop-pur-a" });
  shopB = await Shop.create({ name: "Test Shop Pur B", slug: "test-shop-pur-b" });
  ids.cat = (await Category.create({ name: "Test Pur Cat", slug: "test-pur-cat" })).id;
  ids.urea = (await variant("Test Pur Urea", null, 45, 240)).id; // global
  ids.dap = (await variant("Test Pur DAP", shopA.id, 50, 1250)).id; // shop A
  ids.bOnly = (await variant("Test Pur B Only", shopB.id, 1, 10)).id;
  ids.supA = (await Supplier.create({ shopId: shopA.id, name: "Test Pur Supplier A", phone: "+919822045190" })).id;
  ids.supB = (await Supplier.create({ shopId: shopB.id, name: "Test Pur Supplier B", phone: "+919822045191" })).id;
  ids.supOff = (await Supplier.create({ shopId: shopA.id, name: "Test Pur Band", phone: "+919822045192", status: "inactive" })).id;

  await createUserWithRole(`super${DOMAIN}`, "SUPER_ADMIN");
  await createUserWithRole(`admin${DOMAIN}`, "SHOP_ADMIN", shopA.id);
  s = as((await login(`super${DOMAIN}`)).cookie);
  ids.aCookie = (await login(`admin${DOMAIN}`)).cookie; // ek hi login (OTP cooldown)
  a = as(ids.aCookie);
});

after(async () => {
  srv?.stop();
  await cleanup();
  await sequelize.close();
});

const ITEMS = () => [
  { variantId: ids.urea, quantity: 100, unitPrice: 240, discount: 400, gstRate: 5 },
  { variantId: ids.dap, quantity: "20", unitPrice: "1,250", gstRate: 5 },
];

test("pahunch: bina login 401; customer/delivery 403; platform ko shop chahiye", async () => {
  assert.equal((await api("/purchases")).status, 401);
  const cust = as((await login(`cust${DOMAIN}`)).cookie);
  assert.equal((await cust.get("/purchases")).status, 403);
  await createUserWithRole(`dp${DOMAIN}`, "DELIVERY_PARTNER", shopA.id);
  const dp = as((await login(`dp${DOMAIN}`)).cookie);
  assert.equal((await dp.post("/purchases", {})).status, 403);
  assert.equal((await s.post("/purchases", { supplierId: ids.supA, items: ITEMS() })).data.code, "SHOP_REQUIRED");
});

test("banana: validation (sahi row par), supplier/pack niyam, hisaab", async () => {
  let res = await a.post("/purchases", {
    purchaseDate: "2999-01-01",
    items: [
      { variantId: ids.urea, quantity: 0, unitPrice: -1, gstRate: 7 },
      { variantId: ids.urea, quantity: 2, unitPrice: 10, discount: 50 },
    ],
  });
  assert.equal(res.status, 400);
  assert.deepEqual(res.data.errors, {
    supplierId: "SUPPLIER_REQUIRED",
    purchaseDate: "DATE_INVALID",
    "items.0.quantity": "QUANTITY_INVALID",
    "items.0.unitPrice": "PRICE_INVALID",
    "items.0.gstRate": "GST_RATE_INVALID",
    "items.1.variantId": "ITEM_DUPLICATE",
    "items.1.discount": "DISCOUNT_TOO_HIGH",
  });
  assert.equal((await a.post("/purchases", { supplierId: ids.supA, items: [] })).data.code, "ITEMS_REQUIRED");
  assert.equal((await a.post("/purchases", { supplierId: ids.supB, items: ITEMS() })).data.code, "SUPPLIER_INVALID", "doosri shop ka supplier");
  assert.equal((await a.post("/purchases", { supplierId: ids.supOff, items: ITEMS() })).data.code, "SUPPLIER_INACTIVE");
  res = await a.post("/purchases", { supplierId: ids.supA, items: [{ variantId: ids.bOnly, quantity: 1, unitPrice: 1 }] });
  assert.equal(res.data.code, "VARIANT_INVALID");
  assert.equal(res.data.errors["items.0.variantId"], "VARIANT_INVALID");

  res = await a.post("/purchases", { supplierId: ids.supA, supplierInvoiceNo: "INV-77", notes: "Kharif", items: ITEMS() });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  const po = res.data.purchase;
  assert.equal(po.status, "DRAFT");
  assert.match(po.poNumber, /^PO-\d{5}$/);
  // Urea: 100 x 240 = 24000 - 400 = 23600 + 5% 1180 = 24780; DAP: 20 x 1250 = 25000 + 1250 = 26250
  assert.deepEqual(po.totals, { subtotal: 49000, discountTotal: 400, taxableTotal: 48600, gstTotal: 2430, grandTotal: 51030, receivedValue: 0, returnedValue: 0 });
  assert.equal(po.items[0].lineTotal, 24780);
  assert.equal(po.paymentStatus, "UNPAID");
  assert.equal(po.amountDue, 51030);
  assert.deepEqual(po.can, { editItems: true, order: true, receive: false, cancel: true, pay: false, editDetails: true });
  ids.po = po.id;
  ids.poNumber = po.poNumber;
  ids.uLine = po.items[0].id;
  ids.dLine = po.items[1].id;

  // Draft mein maal nahi le sakte
  assert.equal((await a.post(`/purchases/${po.id}/receive`, { items: [{ itemId: ids.uLine, quantity: 1 }] })).data.code, "PURCHASE_NOT_RECEIVABLE");
});

test("draft badlo (items poori list), phir ORDERED; ORDERED ke baad items lock", async () => {
  let res = await a.patch(`/purchases/${ids.po}`, { items: [...ITEMS(), { variantId: ids.dap, quantity: 1, unitPrice: 1 }] });
  assert.equal(res.data.errors["items.2.variantId"], "ITEM_DUPLICATE");
  res = await a.patch(`/purchases/${ids.po}`, { items: ITEMS(), expectedDate: "2999-01-10" });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.purchase.expectedDate, "2999-01-10", "aane ki ummeed aage ki ho sakti");
  ids.uLine = res.data.purchase.items[0].id;
  ids.dLine = res.data.purchase.items[1].id;

  res = await a.post(`/purchases/${ids.po}/order`);
  assert.equal(res.data.purchase.status, "ORDERED");
  assert.ok(res.data.purchase.orderedAt);
  assert.equal((await a.post(`/purchases/${ids.po}/order`)).data.code, "PURCHASE_NOT_DRAFT");
  assert.equal((await a.patch(`/purchases/${ids.po}`, { items: ITEMS() })).data.code, "PURCHASE_LOCKED");
  res = await a.patch(`/purchases/${ids.po}`, { supplierInvoiceDate: "2026-12-05", notes: "Bill aa gaya" });
  assert.equal(res.status, 200, "bill details baad mein bhi");
});

test("maal aaya (thoda-thoda): stock sirf aaye maal ka, supplier khata, status, zyada nahi", async () => {
  const before = { urea: (await stockOf(ids.aCookie, ids.urea)).quantity, dap: (await stockOf(ids.aCookie, ids.dap)).quantity };

  let res = await a.post(`/purchases/${ids.po}/receive`, { items: [{ itemId: ids.uLine, quantity: 101 }] });
  assert.equal(res.status, 409);
  assert.equal(res.data.code, "RECEIVE_TOO_MUCH");
  assert.equal(res.data.params.pending, 100);
  assert.equal((await a.post(`/purchases/${ids.po}/receive`, { items: [{ itemId: ids.uLine, quantity: 0 }] })).data.code, "NOTHING_TO_RECEIVE");

  res = await a.post(`/purchases/${ids.po}/receive`, {
    receivedDate: "2026-12-06",
    supplierInvoiceNo: "INV-77",
    note: "Pehli gaadi",
    items: [{ itemId: ids.uLine, quantity: 60 }, { itemId: ids.dLine, quantity: "" }],
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  let po = res.data.purchase;
  assert.equal(po.status, "PARTIALLY_RECEIVED");
  assert.equal(po.items[0].receivedQuantity, 60);
  assert.equal(po.items[0].pendingQuantity, 40);
  assert.equal(po.items[1].pendingQuantity, 20);
  assert.equal(po.receipts.length, 1);
  assert.equal(po.receipts[0].value, 14868); // 24780 / 100 x 60
  assert.equal(po.totals.receivedValue, 14868);

  assert.equal((await stockOf(ids.aCookie, ids.urea)).quantity, before.urea + 60, "sirf aaya hua stock");
  assert.equal((await stockOf(ids.aCookie, ids.dap)).quantity, before.dap, "DAP abhi nahi aaya");
  const mv = await StockMovement.findOne({ where: { referenceType: "purchase_receipt", referenceId: po.receipts[0].id } });
  assert.equal(mv.reason, "purchase");
  assert.equal(mv.movementDate, "2026-12-06");
  assert.match(mv.note, new RegExp(ids.poNumber));

  // Supplier ka baaki = aaye maal ki keemat
  let sup = await api(`/suppliers/${ids.supA}`, { cookie: ids.aCookie });
  assert.equal(sup.data.supplier.balance.totalPurchases, 14868);

  // Baaki sab aaya -> RECEIVED
  res = await a.post(`/purchases/${ids.po}/receive`, { items: [{ itemId: ids.uLine, quantity: 40 }, { itemId: ids.dLine, quantity: 20 }] });
  po = res.data.purchase;
  assert.equal(po.status, "RECEIVED");
  assert.equal(po.totals.receivedValue, 51030, "poora maal = poori keemat");
  assert.equal((await stockOf(ids.aCookie, ids.urea)).quantity, before.urea + 100);
  assert.equal((await stockOf(ids.aCookie, ids.dap)).quantity, before.dap + 20);
  sup = await api(`/suppliers/${ids.supA}`, { cookie: ids.aCookie });
  assert.equal(sup.data.supplier.balance.totalPurchases, 51030);
  assert.equal((await a.post(`/purchases/${ids.po}/receive`, { items: [{ itemId: ids.uLine, quantity: 1 }] })).data.code, "PURCHASE_NOT_RECEIVABLE");
  assert.equal((await a.post(`/purchases/${ids.po}/cancel`, {})).data.code, "PURCHASE_NOT_CANCELLABLE");
});

test("ek saath do baar receive: stock do baar nahi judta (lock)", async () => {
  const res = await a.post("/purchases", { supplierId: ids.supA, status: "ORDERED", items: [{ variantId: ids.dap, quantity: 10, unitPrice: 1000 }] });
  assert.equal(res.data.purchase.status, "ORDERED", "seedha ORDERED");
  const po = res.data.purchase;
  const before = (await stockOf(ids.aCookie, ids.dap)).quantity;
  const results = await Promise.all(
    [1, 2, 3].map(() => a.post(`/purchases/${po.id}/receive`, { items: [{ itemId: po.items[0].id, quantity: 10 }] }))
  );
  assert.equal(results.filter((r) => r.status === 200).length, 1, "sirf ek safal");
  assert.equal((await stockOf(ids.aCookie, ids.dap)).quantity, before + 10);
});

test("payment: status, baaki se zyada nahi, supplier khata", async () => {
  let res = await a.post(`/purchases/${ids.po}/payments`, { amount: "60,000" });
  assert.equal(res.status, 409);
  assert.equal(res.data.code, "PAYMENT_EXCEEDS_DUE");
  assert.equal(res.data.params.due, 51030);
  assert.equal((await a.post(`/purchases/${ids.po}/payments`, { amount: 10, method: "bitcoin" })).data.code, "PAYMENT_METHOD_INVALID");

  res = await a.post(`/purchases/${ids.po}/payments`, { amount: 30000, method: "upi", reference: "UPI-123", paymentDate: "2026-12-07" });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.purchase.paymentStatus, "PARTIALLY_PAID");
  assert.equal(res.data.purchase.amountDue, 21030);
  res = await a.post(`/purchases/${ids.po}/payments`, { amount: 21030 });
  assert.equal(res.data.purchase.paymentStatus, "PAID");
  assert.equal(res.data.purchase.payments.length, 2);
  assert.equal(res.data.purchase.can.pay, false);

  const sup = await api(`/suppliers/${ids.supA}`, { cookie: ids.aCookie });
  assert.equal(sup.data.supplier.balance.totalPayments, 51030);
});

test("cancel: draft/ordered hi; shop admin ko doosri shop ka PO nahi; list filters", async () => {
  let res = await a.post("/purchases", { supplierId: ids.supA, items: [{ variantId: ids.urea, quantity: 5, unitPrice: 240 }] });
  const draft = res.data.purchase;
  res = await a.post(`/purchases/${draft.id}/cancel`, { reason: "Galti se bana" });
  assert.equal(res.data.purchase.status, "CANCELLED");
  assert.equal(res.data.purchase.cancelReason, "Galti se bana");
  assert.equal((await a.patch(`/purchases/${draft.id}`, { notes: "x" })).data.code, "PURCHASE_LOCKED");

  res = await s.post("/purchases", { shopId: shopB.id, supplierId: ids.supB, items: [{ variantId: ids.bOnly, quantity: 1, unitPrice: 10 }] });
  assert.equal(res.status, 201, "platform admin shop B ke liye");
  const bPo = res.data.purchase;
  assert.equal((await a.get(`/purchases/${bPo.id}`)).status, 404);
  assert.equal((await a.post(`/purchases/${bPo.id}/order`)).status, 404);

  res = await a.get("/purchases?status=RECEIVED");
  assert.ok(res.data.purchases.some((p) => p.id === ids.po) && res.data.purchases.every((p) => p.status === "RECEIVED"));
  res = await a.get(`/purchases?search=${ids.poNumber}`);
  assert.deepEqual(res.data.purchases.map((p) => p.id), [ids.po]);
  res = await a.get("/purchases?search=INV-77");
  assert.ok(res.data.purchases.some((p) => p.id === ids.po), "bill no. se khoj");
  res = await a.get("/purchases?search=test%20pur%20supplier%20a&limit=100");
  assert.ok(res.data.purchases.length >= 3, "supplier ke naam se");
  res = await a.get("/purchases?paymentStatus=PAID");
  assert.ok(res.data.purchases.every((p) => p.paymentStatus === "PAID"));
  const item = (await a.get(`/purchases?search=${ids.poNumber}`)).data.purchases[0];
  assert.deepEqual([item.itemCount, item.orderedQty, item.receivedQty], [2, 120, 120]);
  res = await s.get(`/purchases?shopId=${shopB.id}`);
  assert.deepEqual(res.data.purchases.map((p) => p.id), [bPo.id]);
  assert.equal((await a.get("/purchases?from=2026-12-10&to=2026-12-01")).data.code, "DATE_RANGE_INVALID");

  // PO ke liye pack khojna
  res = await a.get("/purchases/lookup/variants?search=test%20pur");
  const found = res.data.variants.map((v) => v.variantId);
  assert.ok(found.includes(ids.urea) && found.includes(ids.dap) && !found.includes(ids.bOnly));
  assert.equal(res.data.variants.find((v) => v.variantId === ids.dap).purchasePrice, 1250);
});
