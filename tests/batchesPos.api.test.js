// Batch + expiry (/api/inventory/batches) aur counter billing (/api/pos) - asli server + asli database.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { DOMAIN, cleanup, startServer, sequelize, Shop, Category, Supplier, createUserWithRole } from "./helpers.js";
import { Product, ProductVariant, VariantShopPrice } from "../src/modules/products/models/index.js";
import { StockItem, StockBatch, StockMovement } from "../src/modules/inventory/models/index.js";
import { Order } from "../src/modules/orders/models/index.js";
import { Payment } from "../src/modules/payments/models/index.js";
import { KhataAccount, KhataEntry } from "../src/modules/khata/models/index.js";
import { Notification } from "../src/modules/notifications/models/index.js";
import { runExpirySweep } from "../src/modules/inventory/index.js";
import "../src/modules/index.js"; // notifications ke listener

let srv, api, login, shopA, shopB, cat;
const u = {};
let adminCookie;
let seq = 0;
const rid = () => `test-pos-${Date.now()}-${++seq}`;
const as = (cookie) => ({
  get: (p) => api(p, { cookie }),
  post: (p, body) => api(p, { method: "POST", cookie, body }),
  patch: (p, body) => api(p, { method: "PATCH", cookie, body }),
});
const day = (n) => new Date(Date.now() + 5.5 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10); // IST

/** Naya pack; batches: [{ no, exp (din), qty, price? }], loose = bina batch ka maal */
const pack = async (name, { price = 100, shopId = shopA.id, batches = [], loose = 0, barcode = null, gstRate = 5 } = {}) => {
  const slug = `test-pos-${name.toLowerCase().replace(/\W+/g, "-")}`;
  const p = await Product.create({ name: `Test Pos ${name}`, slug, categoryId: cat.id, unit: "kg", gstRate, taxInclusive: true, shopId });
  const v = await ProductVariant.create({ productId: p.id, shopId, packSize: 1, sku: `TPOS-${name.replace(/\W/g, "").toUpperCase()}`, barcode, sellingPrice: price, purchasePrice: price / 2 });
  const total = loose + batches.reduce((s, b) => s + b.qty, 0);
  const item = await StockItem.create({ shopId: shopA.id, productId: p.id, variantId: v.id, quantity: total });
  v.batch = {};
  for (const b of batches) {
    v.batch[b.no] = await StockBatch.create({ stockItemId: item.id, shopId: shopA.id, productId: p.id, variantId: v.id, batchNumber: b.no, expiryDate: b.exp == null ? null : day(b.exp), quantity: b.qty, sellingPrice: b.price ?? null, purchasePrice: price / 2 });
  }
  return v;
};
const onHand = async (v) => Number((await StockItem.findOne({ where: { shopId: shopA.id, variantId: v.id } })).quantity);
const inBatch = async (v, no) => Number((await StockBatch.findByPk(v.batch[no].id)).quantity);
/** Kul = batches ka jod + bina batch: kabhi batches kul se zyada nahi (saare tests mein) */
const assertConsistent = async (v) => {
  const sum = Number(await StockBatch.sum("quantity", { where: { shopId: shopA.id, variantId: v.id } })) || 0;
  assert.ok(sum <= (await onHand(v)) + 0.001, "batches ka jod kul stock se zyada");
};
const sale = (items, total, extra = {}) => ({ requestId: rid(), items, expectedTotal: total, payments: [{ method: "CASH", amount: total }], ...extra });

before(async () => {
  await cleanup();
  srv = await startServer(5044, { PAYMENT_GATEWAY: "mock", NOTIFY_CONSOLE_QUIET: "true", NOTIFY_RETRY: "off", NOTIFY_CHANNELS: "IN_APP", EXPIRY_ALERTS: "off", ORDER_DELIVERY_CHARGE: "0" });
  ({ api, login } = srv);
  shopA = await Shop.create({ name: "Test Shop Pos A", slug: "test-shop-pos-a", state: "Maharashtra", city: "Pune" });
  shopB = await Shop.create({ name: "Test Shop Pos B", slug: "test-shop-pos-b" });
  cat = await Category.create({ name: "Test Pos Cat", slug: "test-pos-cat" });
  await createUserWithRole(`posadmin${DOMAIN}`, "SHOP_ADMIN", shopA.id, { name: "Counter" });
  await createUserWithRole(`posadminb${DOMAIN}`, "SHOP_ADMIN", shopB.id);
  await createUserWithRole(`poscust${DOMAIN}`, "CUSTOMER", shopA.id, { name: "Ramesh" });
  await createUserWithRole(`posdp${DOMAIN}`, "DELIVERY_PARTNER", shopA.id);
  adminCookie = (await login(`posadmin${DOMAIN}`)).cookie;
  u.a = as(adminCookie);
  for (const [k, e] of [["b", "posadminb"], ["c", "poscust"], ["dp", "posdp"]]) u[k] = as((await login(`${e}${DOMAIN}`)).cookie);
});

after(async () => {
  srv?.stop();
  await cleanup();
  await sequelize.close();
});

// ---------- batch + expiry ----------
test("batch: purane stock ko batch do (kul wahi), naya batch (kul badhta hai), jaanch", async () => {
  const v = await pack("Old", { loose: 10 });
  const url = `/inventory/stock/${v.id}/batches`;
  let res = await u.a.post(url, { batchNumber: "O-1", expiryDate: day(60), quantity: 6 });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  assert.equal(res.data.batch.quantity, 6);
  assert.equal(await onHand(v), 10);
  res = await u.a.post(url, { batchNumber: "O-2", quantity: 5 });
  assert.equal(res.data.code, "BATCH_EXCEEDS_UNBATCHED");
  assert.equal(res.data.params.available, 4);
  res = await u.a.post(url, { batchNumber: "O-2", mode: "new", quantity: 5 });
  assert.equal(res.status, 201);
  assert.equal(await onHand(v), 15);
  assert.equal((await u.a.post(url, { batchNumber: "", quantity: 1 })).data.errors.batchNumber, "BATCH_NUMBER_REQUIRED");
  assert.equal((await u.a.post(url, { batchNumber: "X", mfgDate: day(-5), expiryDate: day(-6), quantity: 1 })).data.errors.expiryDate, "EXPIRY_BEFORE_MFG");
  assert.equal((await u.a.post(url, { batchNumber: "o-1", expiryDate: day(90), quantity: 1 })).data.code, "BATCH_DATES_MISMATCH"); // wahi number, doosri tareekh
  await assertConsistent(v);
});

test("batch list + expiry cards 30 / 15 / 7 / khatam; doosri shop / customer ko nahi", async () => {
  const v = await pack("Expiry", { batches: [{ no: "E-X", exp: -1, qty: 1 }, { no: "E-0", exp: 0, qty: 1 }, { no: "E-7", exp: 7, qty: 1 }, { no: "E-8", exp: 8, qty: 1 }, { no: "E-30", exp: 30, qty: 1 }, { no: "E-31", exp: 31, qty: 1 }] });
  const list = (await u.a.get(`/inventory/batches?variantId=${v.id}`)).data.batches;
  assert.deepEqual(list.map((b) => [b.batchNumber, b.status]), [["E-X", "expired"], ["E-0", "d7"], ["E-7", "d7"], ["E-8", "d15"], ["E-30", "d30"], ["E-31", "ok"]]);
  const { summary } = (await u.a.get("/inventory/batches/summary")).data;
  assert.ok(summary.statuses.expired.count >= 1 && summary.statuses.d7.count >= 2);
  const row = (await u.a.get(`/inventory/stock/${v.id}`)).data.item;
  assert.equal(row.available, 5); // expired bikne layak nahi
  assert.equal(row.expired, 1);
  assert.equal((await u.b.get(`/inventory/batches?variantId=${v.id}`)).data.batches.length, 0);
  assert.equal((await u.b.patch(`/inventory/batches/${v.batch["E-7"].id}`, { expiryDate: day(99) })).status, 404);
  assert.equal((await u.c.get("/inventory/batches")).status, 403);
});

test("expiry suchna: har seama par ek hi baar", async () => {
  await runExpirySweep({ shopId: shopA.id });
  const admin = await sequelize.models.User.findOne({ where: { email: `posadmin${DOMAIN}` } });
  const count = () => Notification.count({ where: { userId: admin.id, type: ["stock.expiring", "stock.expired"] } });
  const first = await count();
  assert.ok(first >= 3, `suchnayein ${first}`);
  assert.equal(await runExpirySweep({ shopId: shopA.id }), 0);
  assert.equal(await count(), first);
});

test("batch-wise badlaav: chune batch se hatao, ginti, itihaas mein batch; expired hatana", async () => {
  const v = await pack("Adjust", { batches: [{ no: "A-1", exp: -3, qty: 4 }, { no: "A-2", exp: 40, qty: 6 }] });
  const move = (body) => u.a.post(`/inventory/stock/${v.id}/movements`, body);
  assert.equal((await move({ type: "remove", reason: "damaged", quantity: 2, batchId: v.batch["A-2"].id })).status, 201);
  assert.equal(await inBatch(v, "A-2"), 4);
  assert.equal((await move({ type: "remove", reason: "sale", quantity: 1, batchId: v.batch["A-1"].id })).data.code, "BATCH_EXPIRED");
  assert.equal((await move({ type: "remove", reason: "sale", quantity: 5 })).data.code, "STOCK_INSUFFICIENT"); // 4 bikne layak, 4 expired
  assert.equal((await move({ type: "remove", reason: "expired", quantity: 4 })).status, 201);
  assert.equal(await inBatch(v, "A-1"), 0);
  assert.equal((await move({ type: "set", reason: "stock_count", quantity: 3, batchId: v.batch["A-2"].id })).status, 201);
  assert.equal(await inBatch(v, "A-2"), 3);
  assert.equal(await onHand(v), 3);
  const { movements } = (await u.a.get(`/inventory/movements?batchId=${v.batch["A-2"].id}`)).data;
  assert.equal(movements.length, 2);
  assert.equal(movements[0].batch.batchNumber, "A-2");
});

test("kharid: maal lete waqt batches; jod galat / expired / wahi line do baar nahi", async () => {
  const v = await pack("Purchase", { loose: 0 });
  const supplier = await Supplier.create({ shopId: shopA.id, name: "Test Pos Supplier", phone: "+919822045111" });
  const po = (await u.a.post("/purchases", { supplierId: supplier.id, status: "ORDERED", items: [{ variantId: v.id, quantity: 10, unitPrice: 50, discount: 100, gstRate: 5 }] })).data.purchase;
  const itemId = po.items[0].id;
  const receive = (items) => u.a.post(`/purchases/${po.id}/receive`, { items });
  assert.equal((await receive([{ itemId, quantity: 5, batches: [{ batchNumber: "P-1", quantity: 4 }] }])).data.errors["items.0.quantity"], "BATCH_TOTAL_MISMATCH");
  assert.equal((await receive([{ itemId, quantity: 1, batches: [{ batchNumber: "P-1", quantity: 1, expiryDate: day(-1) }] }])).data.errors["items.0.batches.0.expiryDate"], "BATCH_ALREADY_EXPIRED");
  assert.equal((await receive([{ itemId, quantity: 6 }, { itemId, quantity: 6 }])).data.errors["items.1.itemId"], "ITEM_DUPLICATE");
  const res = await receive([{ itemId, quantity: 8, batches: [{ batchNumber: "P-1", mfgDate: day(-30), expiryDate: day(300), quantity: 5, sellingPrice: 120 }, { batchNumber: "P-2", expiryDate: day(100), quantity: 3 }] }]);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.purchase.receipts[0].items.length, 2);
  assert.equal((await receive([{ itemId, quantity: 2 }])).status, 200); // bina batch: pehle jaisa
  assert.equal(await onHand(v), 10);
  const p1 = await StockBatch.findOne({ where: { variantId: v.id, batchNumber: "P-1" } });
  assert.equal(Number(p1.quantity), 5);
  assert.equal(Number(p1.purchasePrice), 40); // (500 - 100) / 10
  assert.equal(Number(p1.sellingPrice), 120);
});

test("online order: expired nahi bikta; delivery par FEFO batch ghatta hai", async () => {
  const v = await pack("Online", { batches: [{ no: "N-X", exp: -1, qty: 5 }, { no: "N-2", exp: 90, qty: 3 }, { no: "N-1", exp: 10, qty: 2 }] });
  assert.equal((await u.c.post("/cart/items", { variantId: v.id, quantity: 6 })).data.code, "STOCK_INSUFFICIENT");
  assert.equal((await u.c.post("/cart/items", { variantId: v.id, quantity: 3 })).status, 201);
  const address = { name: "Ramesh", phone: "9822045190", address: "Gat 12", city: "Pune", state: "Maharashtra", pincode: "411001" };
  const order = (await u.c.post("/orders", { requestId: rid(), fulfillment: "pickup", billingAddress: address })).data.order;
  for (const status of ["CONFIRMED", "READY", "DELIVERED"]) assert.equal((await u.a.post(`/orders/${order.id}/status`, { status })).status, 200);
  assert.deepEqual([await inBatch(v, "N-X"), await inBatch(v, "N-1"), await inBatch(v, "N-2")], [5, 0, 2]);
  const detail = (await u.a.get(`/orders/${order.id}`)).data.order;
  assert.deepEqual(detail.items[0].batches.map((b) => b.batchNumber), ["N-1", "N-2"]);
});

// ---------- barcode ----------
test("barcode: scan se product, SKU bhi; anjaana -> jodo; doosre ka barcode nahi; doosri shop ko nahi dikhta", async () => {
  const v = await pack("Scan", { loose: 5, barcode: "8901234500017" });
  let res = await u.a.get("/pos/lookup?code=8901234500017");
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.product.variantId, v.id);
  assert.equal((await u.a.get("/pos/lookup?code=tpos-scan")).data.product.variantId, v.id);
  const upc = await pack("Upc", { loose: 1, barcode: "036000291452" }); // camera 13 ank (aage 0) bhi de sakta hai
  assert.equal((await u.a.get("/pos/lookup?code=0036000291452")).data.product.variantId, upc.id);
  assert.equal((await u.b.get("/pos/lookup?code=8901234500017")).data.code, "BARCODE_NOT_FOUND");
  assert.equal((await u.a.get("/pos/lookup?code=8901234500999")).data.code, "BARCODE_NOT_FOUND");

  // Global catalog product: barcode sirf is shop ke liye judta hai
  const g = await pack("Global", { shopId: null, loose: 5 });
  assert.equal((await u.a.post("/pos/barcodes", { variantId: g.id, barcode: "8901234500017" })).data.code, "BARCODE_TAKEN");
  res = await u.a.post("/pos/barcodes", { variantId: g.id, barcode: "8901234500024" });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal((await u.a.get("/pos/lookup?code=8901234500024")).data.product.variantId, g.id);
  assert.equal((await ProductVariant.findByPk(g.id)).barcode, null);
  assert.equal((await VariantShopPrice.findOne({ where: { variantId: g.id, shopId: shopA.id } })).barcode, "8901234500024");
  // Joda hua barcode product form se bhi dobara nahi lagta
  res = await u.a.post("/products", { name: "Test Pos Clash", categoryId: cat.id, unit: "kg", gstRate: 5, variants: [{ packSize: 1, sellingPrice: 10, purchasePrice: 5, barcode: "8901234500024" }] });
  assert.equal(res.data.code, "BARCODE_TAKEN", JSON.stringify(res.data));
  assert.equal((await u.a.get("/pos/products?search=Test Pos Scan")).data.products.length, 1);
});

// ---------- counter bill ----------
test("pahunch: customer / delivery partner bill nahi bana sakte; doosri shop ka maal nahi", async () => {
  const v = await pack("Access", { loose: 5 });
  assert.equal((await u.c.post("/pos/sales", sale([{ variantId: v.id, quantity: 1 }], 100))).status, 403);
  assert.equal((await u.dp.get("/pos/products")).status, 403);
  assert.equal((await api("/pos/config")).status, 401);
  assert.equal((await u.b.post("/pos/sales", sale([{ variantId: v.id, quantity: 1 }], 100))).status, 404);
  assert.equal(await onHand(v), 5);
});

test("cash bill: FEFO, invoice (batch + expiry ke saath), stock ek baar; wahi request dobara = wahi bill", async () => {
  const v = await pack("Cash", { batches: [{ no: "C-X", exp: -2, qty: 9 }, { no: "C-2", exp: 200, qty: 5 }, { no: "C-1", exp: 20, qty: 2 }] });
  const items = [{ variantId: v.id, quantity: 3 }];
  const q = (await u.a.post("/pos/quote", { items })).data.quote;
  assert.equal(q.ready, true);
  assert.deepEqual(q.lines[0].batches.map((b) => [b.batchNumber, b.quantity]), [["C-1", 2], ["C-2", 1]]);
  const body = sale(items, q.totals.grandTotal);
  const res = await u.a.post("/pos/sales", body);
  assert.equal(res.status, 201, JSON.stringify(res.data));
  assert.equal(res.data.order.status, "DELIVERED");
  assert.equal(res.data.order.paymentStatus, "PAID");
  assert.equal(res.data.order.channel, "pos");
  assert.ok(res.data.invoice.invoiceNumber);
  const again = await u.a.post("/pos/sales", body);
  assert.equal(again.status, 200);
  assert.equal(again.data.duplicate, true);
  assert.equal(again.data.order.id, res.data.order.id);
  assert.deepEqual([await inBatch(v, "C-X"), await inBatch(v, "C-1"), await inBatch(v, "C-2"), await onHand(v)], [9, 0, 4, 13]);
  assert.equal(await Payment.count({ where: { orderId: res.data.order.id } }), 1);

  const inv = (await u.a.get(`/invoices/${res.data.invoice.id}`)).data.invoice;
  assert.equal(inv.buyer.name, "Walk-in customer");
  assert.deepEqual(inv.items[0].batches.map((b) => b.batchNumber), ["C-1", "C-2"]);
  const pdf = await fetch(`${srv.base}/invoices/${inv.id}/pdf`, { headers: { cookie: adminCookie } });
  assert.equal(pdf.status, 200);
  assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 4).toString(), "%PDF");
});

test("ek saath do baar click (wahi requestId): ek hi bill, stock ek hi baar", async () => {
  const v = await pack("Double", { loose: 10 });
  const body = sale([{ variantId: v.id, quantity: 2 }], 200);
  const out = await Promise.all([1, 2, 3].map(() => u.a.post("/pos/sales", body)));
  assert.deepEqual(out.map((r) => r.status).sort(), [200, 200, 201]);
  assert.equal(new Set(out.map((r) => r.data.order.id)).size, 1);
  assert.equal(await onHand(v), 8);
});

test("do counter ek saath aakhri maal: overselling nahi", async () => {
  const v = await pack("Race", { batches: [{ no: "R-1", exp: 50, qty: 3 }, { no: "R-2", exp: 60, qty: 2 }] });
  const out = await Promise.all(Array.from({ length: 5 }, () => u.a.post("/pos/sales", sale([{ variantId: v.id, quantity: 2 }], 200))));
  assert.equal(out.filter((r) => r.status === 201).length, 2);
  assert.ok(out.filter((r) => r.status !== 201).every((r) => r.data.code === "STOCK_INSUFFICIENT"));
  assert.equal(await onHand(v), 1);
  await assertConsistent(v);
});

test("batch chunna: alag daam, expired nahi, maal kam nahi; daam badla to rok", async () => {
  const v = await pack("Pick", { price: 100, batches: [{ no: "K-X", exp: -1, qty: 5 }, { no: "K-1", exp: 10, qty: 2, price: 80 }, { no: "K-2", exp: 99, qty: 5 }] });
  const line = (no, quantity) => [{ variantId: v.id, batchId: v.batch[no].id, quantity }];
  assert.equal((await u.a.post("/pos/sales", sale(line("K-X", 1), 100))).data.code, "BATCH_EXPIRED");
  let res = await u.a.post("/pos/sales", sale(line("K-1", 3), 240));
  assert.equal(res.data.code, "STOCK_INSUFFICIENT");
  assert.equal(res.data.params.available, 2);
  assert.equal((await u.a.post("/pos/sales", sale(line("K-2", 1), 90))).data.code, "PRICE_CHANGED");
  // Apne aap: 2 @ 80 + 1 @ 100, do alag line
  const q = (await u.a.post("/pos/quote", { items: [{ variantId: v.id, quantity: 3 }] })).data.quote;
  assert.deepEqual(q.lines.map((l) => [l.unitPrice, l.quantity]), [[80, 2], [100, 1]]);
  assert.equal(q.totals.grandTotal, 260);
  // Chuna hua batch + apne aap ek hi bill mein: chuna hua pehle
  res = await u.a.post("/pos/sales", sale([{ variantId: v.id, quantity: 2 }, ...line("K-1", 1)], 260));
  assert.equal(res.status, 201, JSON.stringify(res.data));
  assert.deepEqual([await inBatch(v, "K-X"), await inBatch(v, "K-1"), await inBatch(v, "K-2")], [5, 0, 4]);
});

test("sirf expired maal bacha: bikri band (minus stock chalu ho tab bhi); customer ke liye rakha maal counter par nahi bikta", async () => {
  const v = await pack("OnlyExpired", { batches: [{ no: "Z-1", exp: -1, qty: 5 }] });
  assert.equal((await u.a.get(`/pos/products?search=OnlyExpired`)).data.products[0].available, 0);
  assert.equal((await u.a.post("/pos/sales", sale([{ variantId: v.id, quantity: 1 }], 100))).data.code, "STOCK_EXPIRED");
  await sequelize.models.InventorySetting.create({ shopId: shopA.id, allowNegativeStock: true });
  assert.equal((await u.a.post("/pos/sales", sale([{ variantId: v.id, quantity: 1 }], 100))).data.code, "STOCK_EXPIRED");
  await sequelize.models.InventorySetting.destroy({ where: { shopId: shopA.id } });
  const r = await pack("Reserved", { loose: 5 });
  await StockItem.update({ reserved: 4 }, { where: { variantId: r.id } });
  const res = await u.a.post("/pos/sales", sale([{ variantId: r.id, quantity: 2 }], 200));
  assert.equal(res.data.code, "STOCK_INSUFFICIENT");
  assert.equal(res.data.params.available, 1);
});

test("udhaar: kuch nakad + baaki khata mein; bina pehchaan nahi; doosre grahak ka khata nahi chhoota", async () => {
  const v = await pack("Udhaar", { loose: 20 });
  const other = await KhataAccount.create({ shopId: shopA.id, name: "Bina app wala", phone: "+919822000001" });
  const items = [{ variantId: v.id, quantity: 3 }];
  const payments = [{ method: "CASH", amount: 100 }, { method: "UDHAAR", amount: 200 }];
  let res = await u.a.post("/pos/sales", sale(items, 300, { payments }));
  assert.equal(res.data.errors["customer.phone"], "PHONE_REQUIRED");
  assert.equal((await u.a.post("/pos/sales", sale(items, 300, { payments: payments.slice(1) }))).status, 400);
  assert.equal((await u.a.post("/pos/sales", sale(items, 300, { payments: [{ method: "CASH", amount: 250 }] }))).data.code, "PAYMENT_TOTAL_MISMATCH");
  assert.equal(await onHand(v), 20); // galti = kuch nahi ghata

  res = await u.a.post("/pos/sales", sale(items, 300, { payments, customer: { name: "Suresh Patil", phone: "9822000002" } }));
  assert.equal(res.status, 201, JSON.stringify(res.data));
  const account = await KhataAccount.findOne({ where: { shopId: shopA.id, phone: "+919822000002" } });
  const entries = await KhataEntry.findAll({ where: { accountId: account.id } });
  assert.deepEqual(entries.map((e) => [e.type, Number(e.amount)]), [["debit", 200]]);
  assert.equal(await KhataEntry.count({ where: { accountId: other.id } }), 0);

  // Khata chun kar
  res = await u.a.post("/pos/sales", sale([{ variantId: v.id, quantity: 1 }], 100, { payments: [{ method: "UDHAAR", amount: 100 }], customer: { khataAccountId: other.id } }));
  assert.equal(res.status, 201, JSON.stringify(res.data));
  assert.equal(await KhataEntry.count({ where: { accountId: other.id } }), 1);
  assert.equal(res.data.order.contactName, "Bina app wala");
});

test("discount: GST samet hisaab; poori chhoot par bhi bill banta hai", async () => {
  const v = await pack("Discount", { loose: 5, price: 105 });
  const items = [{ variantId: v.id, quantity: 1 }];
  let res = await u.a.post("/pos/sales", { ...sale(items, 95), discount: 10 });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  assert.equal(res.data.order.totals.discountTotal, 10);
  assert.equal((await u.a.post("/pos/sales", { ...sale(items, 0), discount: 200, payments: [] })).data.code, "DISCOUNT_TOO_HIGH");
  res = await u.a.post("/pos/sales", { ...sale(items, 0), discount: 105, payments: [] });
  assert.equal(res.data.order.status, "DELIVERED", JSON.stringify(res.data));
});

test("online (gateway): bill PENDING, paisa aate hi poora + invoice; dobara verify par kuch nahi", async () => {
  const v = await pack("OnlinePay", { batches: [{ no: "Q-1", exp: 50, qty: 5 }] });
  const res = await u.a.post("/pos/sales", sale([{ variantId: v.id, quantity: 2 }], 200, { online: true, payments: [] }));
  assert.equal(res.status, 201, JSON.stringify(res.data));
  const orderId = res.data.order.id;
  assert.equal(res.data.order.status, "PENDING");
  assert.equal(res.data.invoice, null);
  assert.equal(await inBatch(v, "Q-1"), 3);
  const start = await u.a.post("/payments/online", { orderId });
  assert.ok([200, 201].includes(start.status), JSON.stringify(start.data));
  assert.equal((await u.b.post("/payments/online", { orderId })).status, 404); // doosri shop nahi
  const pay = () => u.a.post("/payments/online/mock-complete", { paymentId: start.data.payment.id, outcome: "success" });
  assert.equal((await pay()).status, 200);
  await pay();
  const done = (await u.a.get(`/pos/sales/${orderId}`)).data;
  assert.equal(done.order.status, "DELIVERED");
  assert.ok(done.invoice);
  assert.equal(await inBatch(v, "Q-1"), 3); // stock dobara nahi ghata
});

test("online atka: radd -> maal usi batch mein; ya cash le kar bill poora", async () => {
  const v = await pack("Abandon", { batches: [{ no: "B-1", exp: 50, qty: 5 }] });
  const start = async () => (await u.a.post("/pos/sales", sale([{ variantId: v.id, quantity: 2 }], 200, { online: true, payments: [] }))).data.order.id;
  let id = await start();
  // Bina paise haath se "confirm" / baad mein chhoot nahi
  assert.deepEqual((await u.a.get(`/orders/${id}`)).data.order.actions, { next: [], cancel: true, discount: false });
  assert.equal((await u.a.post(`/orders/${id}/status`, { status: "CONFIRMED" })).data.code, "STATUS_CHANGE_NOT_ALLOWED");
  assert.equal((await u.a.post(`/orders/${id}/cancel`, { reason: "Customer left" })).status, 200);
  assert.equal(await inBatch(v, "B-1"), 5);
  assert.equal(await onHand(v), 5);
  assert.equal((await u.a.post(`/orders/${id}/cancel`, {})).status, 409);
  assert.equal(await onHand(v), 5);
  id = await start();
  assert.equal((await u.a.post("/payments", { orderId: id, method: "CASH", amount: 200 })).status, 201);
  assert.equal((await Order.findByPk(id)).status, "DELIVERED");
  assert.equal(await inBatch(v, "B-1"), 3);
  const net = await StockMovement.sum("quantityChange", { where: { referenceType: "order", referenceId: id } });
  assert.equal(Number(net), -2);
});
