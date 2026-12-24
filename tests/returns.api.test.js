// Maal wapsi (/api/returns): grahak se (invoice) + supplier ko (purchase) - asli server + asli database.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { DOMAIN, cleanup, startServer, sequelize, Shop, Category, Supplier, createUserWithRole } from "./helpers.js";
import { Product, ProductVariant } from "../src/modules/products/models/index.js";
import { StockItem, StockBatch, StockMovement } from "../src/modules/inventory/models/index.js";
import { Order } from "../src/modules/orders/models/index.js";
import { Payment } from "../src/modules/payments/models/index.js";
import { Invoice } from "../src/modules/invoices/models/index.js";
import { SalesReturn, PurchaseReturn } from "../src/modules/returns/models/index.js";
import { PurchaseOrder } from "../src/modules/purchases/models/index.js";
import { KhataEntry } from "../src/modules/khata/models/index.js";

let srv, api, shopA, shopB, cat, supplier;
const u = {};
const cookies = {};
let seq = 0;
const rid = () => `test-ret-${Date.now()}-${++seq}`;
const client = (call, cookie) => ({
  get: (p) => call(p, { cookie }),
  post: (p, body) => call(p, { method: "POST", cookie, body: body || {} }),
  patch: (p, body) => call(p, { method: "PATCH", cookie, body }),
});
const day = (n) => new Date(Date.now() + 5.5 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10); // IST
const ok = (res, status = 200) => (assert.equal(res.status, status, JSON.stringify(res.data)), res.data);
const code = (res, expected, status) => {
  assert.equal(res.data.code, expected, JSON.stringify(res.data));
  if (status) assert.equal(res.status, status);
};

const pack = async (name, { price = 100, batches = [], loose = 0 } = {}) => {
  const p = await Product.create({ name: `Test Ret ${name}`, slug: `test-ret-${name.toLowerCase().replace(/\W+/g, "-")}`, categoryId: cat.id, unit: "kg", gstRate: 5, taxInclusive: true, shopId: shopA.id });
  const v = await ProductVariant.create({ productId: p.id, shopId: shopA.id, packSize: 1, sku: `TRET-${name.replace(/\W/g, "").toUpperCase()}`, sellingPrice: price, purchasePrice: price / 2 });
  const item = await StockItem.create({ shopId: shopA.id, productId: p.id, variantId: v.id, quantity: loose + batches.reduce((s, b) => s + b.qty, 0) });
  v.batch = {};
  for (const b of batches) v.batch[b.no] = await StockBatch.create({ stockItemId: item.id, shopId: shopA.id, productId: p.id, variantId: v.id, batchNumber: b.no, expiryDate: b.exp == null ? null : day(b.exp), quantity: b.qty });
  return v;
};
const onHand = async (v) => Number((await StockItem.findOne({ where: { shopId: shopA.id, variantId: v.id } })).quantity);
const inBatch = async (b) => Number((await StockBatch.findByPk(b.id)).quantity);

/** Counter par bikri -> { orderId, invoiceId } */
const sell = async (v, quantity, payments, { price = 100, customer, online, discount } = {}) => {
  const total = quantity * price - (discount || 0);
  const data = ok(await u.a.post("/pos/sales", { requestId: rid(), items: [{ variantId: v.id, quantity }], discount, expectedTotal: total, payments: online ? [] : payments || [{ method: "CASH", amount: total }], customer, online }), 201);
  const orderId = data.order.id;
  if (online) {
    const { payment } = ok(await u.a.post("/payments/online", { orderId }));
    ok(await u.a.post("/payments/online/mock-complete", { paymentId: payment.id, outcome: "success" }));
  }
  const invoice = await Invoice.findOne({ where: { orderId } });
  return { orderId, invoiceId: invoice.id };
};
const source = async (invoiceId) => ok(await u.a.get(`/returns/sales/source?invoiceId=${invoiceId}`)).source;
/** Poore form jaisa: source se rakam nikaalo, phir bhejo */
const giveBack = async (who, invoiceId, picks, extra = {}) => {
  const s = await source(invoiceId);
  const items = picks.map((p) => {
    const line = s.items.find((i) => p.batchId === undefined || i.batchId === p.batchId);
    return { orderItemId: line.orderItemId, batchId: line.batchId, reason: "not_needed", condition: "sellable", ...p };
  });
  const total = extra.expectedTotal ?? picks.reduce((sum, p) => sum + p.quantity * 100, 0);
  const t = s.totals;
  const refund = Math.min(total, Math.max(0, t.refundable - (t.grandTotal - t.returnTotal - total)));
  return who.post("/returns/sales", { requestId: rid(), invoiceId, items, expectedTotal: total, expectedRefund: refund, ...extra });
};
const cash = { settlement: "refund", method: "CASH" };

before(async () => {
  await cleanup();
  srv = await startServer(5045, { PAYMENT_GATEWAY: "mock", NOTIFY_CONSOLE_QUIET: "true", NOTIFY_RETRY: "off", NOTIFY_CHANNELS: "IN_APP", EXPIRY_ALERTS: "off" });
  api = srv.api;
  shopA = await Shop.create({ name: "Test Shop Ret A", slug: "test-shop-ret-a", state: "Maharashtra", city: "Pune" });
  shopB = await Shop.create({ name: "Test Shop Ret B", slug: "test-shop-ret-b" });
  cat = await Category.create({ name: "Test Ret Cat", slug: "test-ret-cat" });
  supplier = await Supplier.create({ shopId: shopA.id, name: "Test Ret Supplier", phone: "+919811100099" });
  for (const [k, email, role, shop] of [["a", "retadmin", "SHOP_ADMIN", shopA], ["b", "retadminb", "SHOP_ADMIN", shopB], ["c", "retcust", "CUSTOMER", shopA], ["dp", "retdp", "DELIVERY_PARTNER", shopA], ["s", "retsuper", "SUPER_ADMIN", null]]) {
    await createUserWithRole(`${email}${DOMAIN}`, role, shop?.id ?? null, { name: email });
    cookies[k] = (await srv.login(`${email}${DOMAIN}`)).cookie;
    u[k] = client(api, cookies[k]);
  }
});
after(async () => {
  srv?.stop();
  await cleanup();
  await sequelize.close();
});

// ---------- grahak se wapsi ----------
test("aadhi wapsi: batch mein maal, refund PENDING; confirm ke baad hi SUCCESS, order ka baaki 0", async () => {
  const v = await pack("Partial", { batches: [{ no: "P-1", exp: 60, qty: 10 }] });
  const { orderId, invoiceId } = await sell(v, 5);
  assert.equal(await inBatch(v.batch["P-1"]), 5);
  const r = ok(await giveBack(u.a, invoiceId, [{ quantity: 2 }], cash), 201).return;
  assert.equal(r.number.slice(0, 3), "SR-");
  assert.deepEqual([r.totalAmount, r.refundAmount, r.dueAdjusted, r.refundStatus, r.refunded], [200, 200, 0, "PENDING", 0]);
  assert.equal(r.items[0].stockResult, "RESTOCKED");
  assert.equal(await inBatch(v.batch["P-1"]), 7);
  assert.equal(await onHand(v), 7);
  let order = await Order.findByPk(orderId);
  assert.equal(Number(order.amountPaid), 500); // confirm se pehle paisa gaya nahi maana
  assert.equal(order.paymentStatus, "PAID");

  code(await u.a.post(`/returns/sales/${r.id}/refund/confirm`, {}), "OUTCOME_INVALID", 400);
  const done = ok(await u.a.post(`/returns/sales/${r.id}/refund/confirm`, { outcome: "SUCCESS" })).return;
  assert.deepEqual([done.refundStatus, done.refunded], ["SUCCESS", 200]);
  code(await u.a.post(`/returns/sales/${r.id}/refund/confirm`, { outcome: "SUCCESS" }), "REFUND_NOT_PENDING", 409); // dobara click
  order = await Order.findByPk(orderId);
  assert.deepEqual([Number(order.amountPaid), Number(order.returnTotal), order.paymentStatus], [300, 200, "PAID"]);
  const pays = ok(await u.a.get(`/payments/order/${orderId}`));
  assert.equal(pays.order.amountDue, 0);
  assert.equal(pays.actions.record, false);
  const mv = await StockMovement.findOne({ where: { referenceType: "sales_return", referenceId: r.id } });
  assert.deepEqual([mv.reason, Number(mv.quantityChange), mv.batchId], ["customer_return", 2, v.batch["P-1"].id]);
});

test("baar-baar wapsi: kul biki maatra se zyada nahi; rakam ka jod paisa-paisa sahi (discount ke saath)", async () => {
  const v = await pack("Repeat", { batches: [{ no: "R-1", exp: 60, qty: 5 }] });
  const { orderId, invoiceId } = await sell(v, 3, null, { discount: 200 }); // 300 - 200 = 100, teen pack: 33.33 / 33.34 / 33.33
  const amounts = [];
  for (const expectedTotal of [33.33, 33.34, 33.33]) {
    code(await giveBack(u.a, invoiceId, [{ quantity: 1 }], { ...cash, expectedTotal: 34 }), "RETURN_CHANGED", 409);
    amounts.push(ok(await giveBack(u.a, invoiceId, [{ quantity: 1 }], { ...cash, expectedTotal }), 201).return.totalAmount);
  }
  assert.equal(Math.round(amounts.reduce((a, b) => a + b, 0) * 100), 10000);
  const more = await giveBack(u.a, invoiceId, [{ quantity: 1 }], cash);
  code(more, "RETURN_TOO_MUCH", 409);
  assert.equal(more.data.params.remaining, 0);
  assert.equal(await inBatch(v.batch["R-1"]), 5);
  assert.equal(Number((await Order.findByPk(orderId)).returnTotal), 100);
  assert.equal((await source(invoiceId)).items[0].remaining, 0);
});

test("ek hi baar mein zyada / aadha pack / galat line / bina wajah: nahi", async () => {
  const v = await pack("Bad", { batches: [{ no: "B-1", exp: 60, qty: 5 }] });
  const { invoiceId } = await sell(v, 2);
  code(await giveBack(u.a, invoiceId, [{ quantity: 3 }], cash), "RETURN_TOO_MUCH", 409);
  code(await giveBack(u.a, invoiceId, [{ quantity: 0.5 }], cash), "QUANTITY_WHOLE", 400);
  code(await giveBack(u.a, invoiceId, [{ quantity: 1, orderItemId: 999999 }], cash), "RETURN_ITEM_INVALID", 400);
  code(await giveBack(u.a, invoiceId, [{ quantity: 1 }, { quantity: 1 }], cash), "RETURN_ITEM_DUPLICATE", 400);
  code(await giveBack(u.a, invoiceId, [{ quantity: 1, reason: "" }], cash), "RETURN_REASON_REQUIRED", 400);
  code(await giveBack(u.a, invoiceId, [{ quantity: 1, condition: "ok" }], cash), "RETURN_CONDITION_REQUIRED", 400);
  code(await giveBack(u.a, invoiceId, [{ quantity: 1, reason: "other" }], cash), "RETURN_NOTE_REQUIRED", 400);
  code(await giveBack(u.a, invoiceId, [{ quantity: 1 }], {}), "SETTLEMENT_REQUIRED", 400);
  code(await giveBack(u.a, invoiceId, [{ quantity: 1 }], { ...cash, requestId: "" }), "REQUEST_ID_INVALID", 400);
  assert.equal(await SalesReturn.count({ where: { invoiceId } }), 0);
  assert.equal(await inBatch(v.batch["B-1"]), 3);
});

test("stock mein sirf bikne layak + bina expire: khula / kharab / expired batch wapas nahi judta", async () => {
  const v = await pack("Condition", { batches: [{ no: "C-1", exp: 60, qty: 10 }] });
  const { invoiceId } = await sell(v, 4);
  for (const condition of ["damaged", "opened"]) {
    const r = ok(await giveBack(u.a, invoiceId, [{ quantity: 1, condition, reason: "damaged" }], cash), 201).return;
    assert.equal(r.items[0].stockResult, "NOT_SELLABLE");
    assert.equal(r.totalAmount, 100); // paisa phir bhi
  }
  assert.equal(await inBatch(v.batch["C-1"]), 6);
  await StockBatch.update({ expiryDate: day(-1) }, { where: { id: v.batch["C-1"].id } }); // bikne ke baad expire
  assert.equal((await source(invoiceId)).items[0].expired, true);
  const r = ok(await giveBack(u.a, invoiceId, [{ quantity: 1, condition: "sellable" }], cash), 201).return;
  assert.equal(r.items[0].stockResult, "EXPIRED");
  assert.equal(await inBatch(v.batch["C-1"]), 6);
  assert.equal(await onHand(v), 6);
});

test("do batch se bika: har batch ki apni seema, maal apne batch mein", async () => {
  const v = await pack("Two", { batches: [{ no: "T-1", exp: 20, qty: 2 }, { no: "T-2", exp: 90, qty: 5 }], loose: 0 });
  const data = ok(await u.a.post("/pos/sales", { requestId: rid(), items: [{ variantId: v.id, quantity: 4 }], expectedTotal: 400, payments: [{ method: "CASH", amount: 400 }] }), 201);
  const invoice = await Invoice.findOne({ where: { orderId: data.order.id } });
  const s = await source(invoice.id);
  assert.deepEqual(s.items.map((i) => [i.batchNumber, i.remaining]), [["T-1", 2], ["T-2", 2]]);
  code(await giveBack(u.a, invoice.id, [{ quantity: 3, batchId: v.batch["T-2"].id }], cash), "RETURN_TOO_MUCH", 409);
  ok(await giveBack(u.a, invoice.id, [{ quantity: 1, batchId: v.batch["T-1"].id }, { quantity: 2, batchId: v.batch["T-2"].id }], cash), 201);
  assert.deepEqual([await inBatch(v.batch["T-1"]), await inBatch(v.batch["T-2"])], [1, 5]);
});

test("udhaar bikri: wapsi se khata ghatta hai; nakad kabhi nahi", async () => {
  const v = await pack("Udhaar", { batches: [{ no: "U-1", exp: 60, qty: 10 }] });
  const { orderId, invoiceId } = await sell(v, 5, [{ method: "CASH", amount: 200 }, { method: "UDHAAR", amount: 300 }], { customer: { name: "Test Kisan", phone: "9811100001" } });
  const khata = async () => {
    const acc = ok(await u.a.get("/khata/accounts?search=9811100001")).accounts[0];
    return acc.balance.balance;
  };
  assert.equal(await khata(), 300);
  let r = ok(await giveBack(u.a, invoiceId, [{ quantity: 2 }], {}), 201).return; // sab udhaar se: tareeka chunna zaroori nahi
  assert.deepEqual([r.refundStatus, r.khataCredit, r.refunded], ["SUCCESS", 200, 0]);
  assert.equal(await khata(), 100);
  // Ab 200: 100 udhaar ghatega, 100 nakad refund
  r = ok(await giveBack(u.a, invoiceId, [{ quantity: 2 }], cash), 201).return;
  assert.deepEqual([r.khataCredit, r.refundStatus], [100, "PENDING"]);
  assert.equal(r.refunds.find((p) => p.method === "CASH").amount, 100);
  assert.equal(await khata(), 0);
  // Aakhri 100: naqad ke badle khate mein jama (advance)
  r = ok(await giveBack(u.a, invoiceId, [{ quantity: 1 }], { settlement: "khata" }), 201).return;
  assert.deepEqual([r.refundStatus, r.khataCredit], ["SUCCESS", 100]);
  assert.equal(await khata(), -100);
  const entry = await KhataEntry.findOne({ where: { orderId }, order: [["id", "DESC"]] });
  assert.equal(entry.kind, "adjustment");
  assert.equal(Number((await Order.findByPk(orderId)).returnTotal), 500);
});

test("baaki wala order: wapsi pehle baaki ghatati hai, phir refund", async () => {
  const v = await pack("Due", { batches: [{ no: "D-1", exp: 60, qty: 10 }] });
  const { orderId, invoiceId } = await sell(v, 5);
  // Customer ka purana payment wapas -> order par 300 baaki (jaise aadha diya order)
  const pay = await Payment.findOne({ where: { orderId, type: "payment" } });
  ok(await u.a.post(`/payments/${pay.id}/refund`, { amount: 300, requestId: rid() }), 201);
  let r = ok(await giveBack(u.a, invoiceId, [{ quantity: 2 }], {}), 201).return;
  assert.deepEqual([r.dueAdjusted, r.refundAmount, r.refundStatus], [200, 0, "NONE"]);
  let p = ok(await u.a.get(`/payments/order/${orderId}`)).order;
  assert.deepEqual([p.amountDue, p.paymentStatus], [100, "PARTIALLY_PAID"]);
  code(await u.a.post("/payments", { orderId, method: "CASH", amount: 150, requestId: rid() }), "PAYMENT_EXCEEDS_DUE", 409);
  r = ok(await giveBack(u.a, invoiceId, [{ quantity: 2 }], cash), 201).return;
  assert.deepEqual([r.dueAdjusted, r.refundAmount], [100, 100]);
  p = ok(await u.a.get(`/payments/order/${orderId}`)).order;
  assert.equal(p.amountDue, 0);
});

test("refund fail -> dobara doosre tareeke se; UPI mein reference zaroori; duplicate reference nahi", async () => {
  const v = await pack("Retry", { batches: [{ no: "RT-1", exp: 60, qty: 10 }] });
  const { orderId, invoiceId } = await sell(v, 3);
  const { id } = ok(await giveBack(u.a, invoiceId, [{ quantity: 1 }], cash), 201).return;
  code(await u.a.post(`/returns/sales/${id}/refund`, { settlement: "refund", method: "UPI" }), "REFUND_NOT_NEEDED", 409); // abhi PENDING hai
  let r = ok(await u.a.post(`/returns/sales/${id}/refund/confirm`, { outcome: "FAILED", note: "Cash nahi tha" })).return;
  assert.deepEqual([r.refundStatus, r.refundLeft, r.actions.retry], ["FAILED", 100, true]);
  assert.equal(Number((await Order.findByPk(orderId)).amountPaid), 300);
  // Beech mein nayi wapsi: purana fail hua paisa isme nahi judta
  assert.equal(ok(await giveBack(u.a, invoiceId, [{ quantity: 1 }], cash), 201).return.refundAmount, 100);
  r = ok(await u.a.post(`/returns/sales/${id}/refund`, { settlement: "refund", method: "UPI" })).return;
  assert.equal(r.refundStatus, "PENDING");
  code(await u.a.post(`/returns/sales/${id}/refund/confirm`, { outcome: "SUCCESS" }), "TRANSACTION_ID_REQUIRED", 400);
  const ref = `TESTREF${Date.now()}`;
  r = ok(await u.a.post(`/returns/sales/${id}/refund/confirm`, { outcome: "SUCCESS", transactionId: ref })).return;
  assert.equal(r.refundStatus, "SUCCESS");
  const second = ok(await giveBack(u.a, invoiceId, [{ quantity: 1 }], { settlement: "refund", method: "UPI" }), 201).return;
  code(await u.a.post(`/returns/sales/${second.id}/refund/confirm`, { outcome: "SUCCESS", transactionId: ref }), "DUPLICATE_TRANSACTION", 409);
  // Walk-in (naam/mobile nahi) ke khate mein nahi
  ok(await u.a.post(`/returns/sales/${second.id}/refund/confirm`, { outcome: "FAILED" }));
  code(await u.a.post(`/returns/sales/${second.id}/refund`, { settlement: "khata" }), "KHATA_CUSTOMER_REQUIRED", 409);
});

test("online refund: gateway haan kahe tabhi SUCCESS; pending / fail alag; haath se pakka nahi", async () => {
  const v = await pack("Online", { batches: [{ no: "ON-1", exp: 60, qty: 20 }] });
  const viaGateway = { settlement: "refund", method: "ONLINE" };
  const one = await sell(v, 2, null, { online: true });
  assert.equal(ok(await giveBack(u.a, one.invoiceId, [{ quantity: 1 }], viaGateway), 201).return.refundStatus, "SUCCESS");
  const cashSale = await sell(v, 1);
  code(await giveBack(u.a, cashSale.invoiceId, [{ quantity: 1 }], viaGateway), "REFUND_EXCEEDS_PAYMENT", 409); // nakad bikri online wapas nahi
  assert.equal(await SalesReturn.count({ where: { invoiceId: cashSale.invoiceId } }), 0); // sab rollback

  const env = { PAYMENT_GATEWAY: "mock", NOTIFY_CONSOLE_QUIET: "true", NOTIFY_RETRY: "off", NOTIFY_CHANNELS: "IN_APP", EXPIRY_ALERTS: "off" };
  const slow = await startServer(5046, { ...env, MOCK_REFUND: "pending" });
  try {
    const a = client(slow.api, cookies.a);
    const r = ok(await giveBack(a, one.invoiceId, [{ quantity: 1 }], viaGateway), 201).return;
    assert.deepEqual([r.refundStatus, r.actions.confirm, r.actions.sync], ["PENDING", false, true]);
    code(await a.post(`/returns/sales/${r.id}/refund/confirm`, { outcome: "SUCCESS" }), "REFUND_NOT_PENDING", 409);
    assert.equal(ok(await a.post(`/returns/sales/${r.id}/refund/sync`)).return.refundStatus, "SUCCESS");
  } finally {
    slow.stop();
  }
  const two = await sell(v, 1, null, { online: true });
  const bad = await startServer(5047, { ...env, MOCK_REFUND: "fail" });
  try {
    const r = ok(await giveBack(client(bad.api, cookies.a), two.invoiceId, [{ quantity: 1 }], viaGateway), 201).return;
    assert.deepEqual([r.refundStatus, r.refundLeft], ["FAILED", 100]);
    assert.equal(ok(await u.a.post(`/returns/sales/${r.id}/refund`, viaGateway)).return.refundStatus, "SUCCESS"); // dobara
  } finally {
    bad.stop();
  }
});

test("dobara submit = wahi wapsi; ek saath 5 request: maatra se zyada kabhi nahi", async () => {
  const v = await pack("Dup", { batches: [{ no: "DU-1", exp: 60, qty: 10 }] });
  const { orderId, invoiceId } = await sell(v, 4);
  const requestId = rid();
  const line = (await source(invoiceId)).items[0];
  const body = { requestId, invoiceId, items: [{ orderItemId: line.orderItemId, batchId: line.batchId, quantity: 1, reason: "not_needed", condition: "sellable" }], expectedTotal: 100, expectedRefund: 100, ...cash };
  const same = await Promise.all([1, 2, 3].map(() => u.a.post("/returns/sales", body)));
  assert.deepEqual(same.map((r) => r.status).sort(), [200, 200, 201]);
  assert.equal(new Set(same.map((r) => r.data.return.id)).size, 1);
  assert.equal(await inBatch(v.batch["DU-1"]), 7);
  const race = await Promise.all([1, 2, 3, 4, 5].map(() => u.a.post("/returns/sales", { ...body, requestId: rid(), items: [{ ...body.items[0], quantity: 3 }], expectedTotal: 300, expectedRefund: 300 })));
  assert.equal(race.filter((r) => r.status === 201).length, 1);
  assert.equal(await inBatch(v.batch["DU-1"]), 10);
  assert.equal(Number((await Order.findByPk(orderId)).returnTotal), 400);
  const refunds = await Payment.sum("amount", { where: { orderId, type: "refund" } });
  assert.equal(Number(refunds), 400);
});

test("grahak ka online order: deliver se pehle wapsi nahi, baad mein ho", async () => {
  const v = await pack("Delivered", { batches: [{ no: "DL-1", exp: 60, qty: 5 }] });
  ok(await u.c.post("/cart/items", { variantId: v.id, quantity: 2, shopId: shopA.id }), 201);
  const order = ok(await u.c.post("/orders", { requestId: rid(), shopId: shopA.id, fulfillment: "pickup", paymentMethod: "cod", billingAddress: { name: "Ramesh", phone: "9822045190", address: "Main road", city: "Pune", state: "Maharashtra", pincode: "411001" } }), 201).order;
  ok(await u.a.post(`/orders/${order.id}/status`, { status: "CONFIRMED" }));
  const invoice = await Invoice.findOne({ where: { orderId: order.id } });
  const s = ok(await u.a.get(`/returns/sales/source?orderId=${order.id}`)).source;
  assert.equal(s.allowed, false);
  code(await giveBack(u.a, invoice.id, [{ quantity: 1 }], cash), "ORDER_NOT_RETURNABLE", 409);
  for (const status of ["READY", "DELIVERED"]) ok(await u.a.post(`/orders/${order.id}/status`, { status }));
  const r = ok(await giveBack(u.a, invoice.id, [{ quantity: 2 }], {}), 201).return; // paisa aaya hi nahi tha
  assert.deepEqual([r.refundStatus, r.dueAdjusted], ["NONE", 200]);
  assert.equal(ok(await u.c.get(`/orders/${order.id}`)).order.amountDue, 0);
  assert.equal(await inBatch(v.batch["DL-1"]), 5);
});

// ---------- supplier ko wapsi ----------
const buy = async (v, batches, { paid = 0, unitPrice = 50 } = {}) => {
  const quantity = batches.reduce((s, b) => s + b.quantity, 0);
  const po = ok(await u.a.post("/purchases", { supplierId: supplier.id, status: "ORDERED", purchaseDate: day(0), items: [{ variantId: v.id, quantity, unitPrice, discount: 0, gstRate: 5 }] }), 201).purchase;
  ok(await u.a.post(`/purchases/${po.id}/receive`, { receivedDate: day(0), items: [{ itemId: po.items[0].id, quantity, batches: batches.every((b) => b.batchNumber) ? batches : [] }] }));
  if (paid) ok(await u.a.post(`/purchases/${po.id}/payments`, { amount: paid, paymentDate: day(0), method: "cash" }));
  return po.id;
};
const owed = async () => ok(await u.a.get(`/suppliers/${supplier.id}`)).supplier.balance.outstanding;
const sendBack = async (who, purchaseId, picks, extra = {}) => {
  const s = ok(await u.a.get(`/returns/purchases/source/${purchaseId}`)).source;
  return who.post("/returns/purchases", { requestId: rid(), purchaseId, items: picks.map((p) => ({ receiptItemId: (p.batch ? s.items.find((i) => i.batches[0].batchNumber === p.batch) : s.items[0]).receiptItemId, batchId: p.batchId, quantity: p.quantity, reason: p.reason || "damaged" })), ...extra });
};

test("supplier ko wapsi: aadhi, baar-baar, seema; stock, supplier baaki aur PO baaki", async () => {
  const v = await pack("Buy");
  const start = await owed();
  const poId = await buy(v, [{ batchNumber: "PB-1", expiryDate: day(90), quantity: 6 }, { batchNumber: "PB-2", expiryDate: day(120), quantity: 4 }]); // 10 x 50 + 5% = 525
  assert.equal(await owed(), start + 525);
  const r = ok(await sendBack(u.a, poId, [{ batch: "PB-1", quantity: 2 }]), 201).return;
  assert.equal(r.number.slice(0, 3), "PR-");
  assert.deepEqual([r.totalAmount, r.gstTotal, r.taxableTotal], [105, 5, 100]);
  assert.equal(await owed(), start + 420);
  const batch = (no) => StockBatch.findOne({ where: { variantId: v.id, batchNumber: no } });
  assert.equal(Number((await batch("PB-1")).quantity), 4);
  assert.equal(await onHand(v), 8);
  let po = ok(await u.a.get(`/purchases/${poId}`)).purchase;
  assert.deepEqual([po.amountDue, po.totals.returnedValue], [420, 105]);
  code(await sendBack(u.a, poId, [{ batch: "PB-1", quantity: 5 }]), "RETURN_TOO_MUCH", 409);
  ok(await sendBack(u.a, poId, [{ batch: "PB-1", quantity: 4 }, { batch: "PB-2", quantity: 4 }]), 201);
  code(await sendBack(u.a, poId, [{ batch: "PB-2", quantity: 1 }]), "RETURN_TOO_MUCH", 409);
  assert.equal(await owed(), start);
  assert.equal(await onHand(v), 0);
  po = ok(await u.a.get(`/purchases/${poId}`)).purchase;
  assert.deepEqual([po.amountDue, po.can.pay], [0, false]);
  code(await u.a.post(`/purchases/${poId}/payments`, { amount: 10, paymentDate: day(0), method: "cash" }), "PAYMENT_EXCEEDS_DUE", 409);
});

test("supplier ko wapsi: bik chuka / order ka rakha maal nahi; expired batch ja sakta hai; paid PO -> supplier par advance", async () => {
  const v = await pack("Buy2");
  const poId = await buy(v, [{ batchNumber: "PC-1", expiryDate: day(90), quantity: 5 }], { paid: 262.5 });
  await sell(v, 3);
  const over = await sendBack(u.a, poId, [{ quantity: 3 }]);
  code(over, "STOCK_INSUFFICIENT", 409);
  assert.equal(over.data.params.available, 2);
  await StockItem.update({ reserved: 1 }, { where: { variantId: v.id } });
  code(await sendBack(u.a, poId, [{ quantity: 2 }]), "STOCK_INSUFFICIENT", 409);
  await StockItem.update({ reserved: 0 }, { where: { variantId: v.id } });
  await StockBatch.update({ expiryDate: day(-2) }, { where: { variantId: v.id } });
  const before = await owed();
  ok(await sendBack(u.a, poId, [{ quantity: 2, reason: "expired" }]), 201);
  assert.equal(await owed(), before - 105);
  assert.equal(ok(await u.a.get(`/purchases/${poId}`)).purchase.paymentStatus, "PAID");
  assert.equal(await onHand(v), 0);
});

test("bina batch ki purani kharid: shop batch chunti hai; galat batch nahi; minus stock kabhi nahi", async () => {
  const v = await pack("Buy3");
  const poId = await buy(v, [{ quantity: 5 }]);
  ok(await u.a.post(`/inventory/stock/${v.id}/batches`, { batchNumber: "LATE-1", expiryDate: day(50), quantity: 3 }), 201);
  await u.a.patch("/inventory/settings", { allowNegativeStock: true });
  const s = ok(await u.a.get(`/returns/purchases/source/${poId}`)).source;
  assert.deepEqual(s.items[0].batches.map((b) => [b.batchNumber, b.available]), [[null, 2], ["LATE-1", 3]]);
  code(await sendBack(u.a, poId, [{ quantity: 3 }]), "STOCK_INSUFFICIENT", 409); // bina batch sirf 2
  code(await sendBack(u.a, poId, [{ quantity: 1, batchId: 999999 }]), "STOCK_INSUFFICIENT", 409);
  ok(await sendBack(u.a, poId, [{ quantity: 3, batchId: s.items[0].batches[1].batchId }]), 201);
  assert.equal(await onHand(v), 2);
});

test("supplier wapsi: dobara submit = wahi; ek saath: maatra se zyada nahi", async () => {
  const v = await pack("Buy4");
  const poId = await buy(v, [{ batchNumber: "PD-1", expiryDate: day(90), quantity: 4 }]);
  const start = await owed();
  const requestId = rid();
  const same = await Promise.all([1, 2, 3].map(() => sendBack(u.a, poId, [{ quantity: 1 }], { requestId })));
  assert.deepEqual(same.map((r) => r.status).sort(), [200, 200, 201]);
  const race = await Promise.all([1, 2, 3, 4].map(() => sendBack(u.a, poId, [{ quantity: 3 }])));
  assert.equal(race.filter((r) => r.status === 201).length, 1);
  assert.equal(await PurchaseReturn.count({ where: { purchaseOrderId: poId } }), 2);
  assert.equal(await onHand(v), 0);
  assert.equal(await owed(), start - 210);
  assert.equal(Number((await PurchaseOrder.findByPk(poId)).returnedValue), 210);
});

// ---------- pahunch, switch, rasid, itihaas ----------
test("doosri shop / grahak / delivery partner ko nahi; super admin ko har shop", async () => {
  const v = await pack("Access", { batches: [{ no: "AC-1", exp: 60, qty: 5 }] });
  const { invoiceId } = await sell(v, 2);
  code(await giveBack(u.b, invoiceId, [{ quantity: 1 }], cash), "INVOICE_NOT_FOUND", 404);
  const r = ok(await giveBack(u.s, invoiceId, [{ quantity: 1 }], cash), 201).return;
  for (const p of [`/returns/sales/${r.id}`, `/returns/sales/${r.id}/receipt`]) assert.equal((await u.b.get(p)).status, 404);
  assert.equal((await u.b.post(`/returns/sales/${r.id}/refund/confirm`, { outcome: "SUCCESS" })).status, 404);
  assert.equal(ok(await u.b.get(`/returns/sales?shopId=${shopA.id}`)).returns.length, 0);
  assert.equal(ok(await u.b.get("/returns/sales/sources")).sources.length, 0);
  for (const who of [u.c, u.dp]) for (const p of ["/returns/sales", "/returns/purchases", "/returns/settings"]) assert.equal((await who.get(p)).status, 403);
  assert.equal((await api("/returns/sales")).status, 401);
  assert.ok(ok(await u.s.get(`/returns/sales?shopId=${shopA.id}`)).returns.some((x) => x.id === r.id));
});

test("wapsi chalu / band: shop admin apni, super admin koi bhi; band par nayi nahi, purani ka refund chalta hai", async () => {
  const v = await pack("Switch", { batches: [{ no: "SW-1", exp: 60, qty: 5 }] });
  const { invoiceId } = await sell(v, 3);
  const old = ok(await giveBack(u.a, invoiceId, [{ quantity: 1 }], cash), 201).return;
  const poId = await buy(v, [{ batchNumber: "SW-2", expiryDate: day(90), quantity: 2 }]);
  assert.deepEqual(ok(await u.a.patch("/returns/settings", { salesEnabled: false, shopId: shopB.id })).settings, { shop: { id: shopA.id, name: shopA.name }, salesEnabled: false, purchaseEnabled: true }); // bheji shopId nazarandaz
  assert.equal(ok(await u.b.get("/returns/settings")).settings.salesEnabled, true);
  code(await giveBack(u.a, invoiceId, [{ quantity: 1 }], cash), "SALES_RETURN_OFF", 409);
  ok(await u.a.post(`/returns/sales/${old.id}/refund/confirm`, { outcome: "SUCCESS" }));
  ok(await u.s.patch("/returns/settings", { purchaseEnabled: false, salesEnabled: true, shopId: shopA.id }));
  code(await sendBack(u.a, poId, [{ quantity: 1 }]), "PURCHASE_RETURN_OFF", 409);
  ok(await giveBack(u.a, invoiceId, [{ quantity: 1 }], cash), 201);
  code(await u.s.patch("/returns/settings", { salesEnabled: false }), "SHOP_REQUIRED", 400);
  code(await u.a.patch("/returns/settings", { salesEnabled: "no" }), "FIELD_INVALID", 400);
  ok(await u.a.patch("/returns/settings", { purchaseEnabled: true }));
});

test("cash on delivery chalu / band: shop admin aur super admin; band par order nahi; akela tareeka band nahi", async () => {
  const url = `/payments/shops/${shopA.id}/cod`;
  assert.equal(ok(await u.a.patch(url, { enabled: false })).settings.checkoutCod, false);
  assert.equal(ok(await u.c.get(`/payments/config?shopId=${shopA.id}`)).config.cod, false);
  const v = await pack("Cod", { batches: [{ no: "CD-1", exp: 60, qty: 5 }] });
  ok(await u.c.post("/cart/items", { variantId: v.id, quantity: 1, shopId: shopA.id }), 201);
  const order = () => u.c.post("/orders", { requestId: rid(), shopId: shopA.id, fulfillment: "pickup", paymentMethod: "cod", billingAddress: { name: "Ramesh", phone: "9822045190", address: "Main road", city: "Pune", state: "Maharashtra", pincode: "411001" } });
  code(await order(), "PAYMENT_METHOD_DISABLED", 409);
  assert.equal(ok(await u.s.patch(url, { enabled: true })).settings.checkoutCod, true);
  ok(await order(), 201);
  assert.ok([403, 404].includes((await u.b.patch(url, { enabled: false })).status));
  assert.equal((await u.c.patch(url, { enabled: false })).status, 403);
  const { settings } = ok(await u.a.get(`/payments/shops/${shopA.id}/settings`));
  const put = await api(`/payments/shops/${shopA.id}/settings`, { method: "PUT", cookie: cookies.a, body: { ...settings, checkoutOnline: false, gateway: { provider: "inherit" } } });
  ok(put);
  code(await u.a.patch(url, { enabled: false }), "COD_ONLY_METHOD", 409);
});

test("rasid (PDF), itihaas, khoj, refund status filter, sources", async () => {
  const v = await pack("List", { batches: [{ no: "LS-1", exp: 60, qty: 5 }] });
  const { orderId, invoiceId } = await sell(v, 2);
  const r = ok(await giveBack(u.a, invoiceId, [{ quantity: 1 }], cash), 201).return;
  const poId = await buy(v, [{ batchNumber: "LS-2", expiryDate: day(90), quantity: 2 }]);
  const pr = ok(await sendBack(u.a, poId, [{ batch: "LS-2", quantity: 1 }]), 201).return;
  for (const p of [`/returns/sales/${r.id}/receipt`, `/returns/purchases/${pr.id}/receipt?download=1`]) {
    const res = await fetch(`${srv.base}${p}`, { headers: { cookie: cookies.a } });
    assert.equal(res.headers.get("content-type"), "application/pdf");
    assert.equal(Buffer.from(await res.arrayBuffer()).subarray(0, 4).toString(), "%PDF");
  }
  const find = async (q) => ok(await u.a.get(`/returns/sales?${q}`)).returns.map((x) => x.id);
  assert.deepEqual(await find(`search=${r.number}`), [r.id]);
  assert.deepEqual(await find(`orderId=${orderId}&refundStatus=PENDING`), [r.id]);
  assert.deepEqual(await find(`orderId=${orderId}&refundStatus=SUCCESS`), []);
  ok(await u.a.post(`/returns/sales/${r.id}/refund/confirm`, { outcome: "SUCCESS" }));
  assert.deepEqual(await find(`orderId=${orderId}&refundStatus=SUCCESS`), [r.id]);
  assert.deepEqual(await find(`orderId=${orderId}&to=${day(-1)}`), []);
  assert.equal(ok(await u.a.get(`/returns/purchases?purchaseId=${poId}`)).returns[0].id, pr.id);
  const invoice = await Invoice.findByPk(invoiceId);
  const list = ok(await u.a.get(`/returns/sales/sources?search=${encodeURIComponent(invoice.invoiceNumber)}`)).sources;
  assert.equal(list[0].id, invoiceId);
  assert.equal(list[0].returned, 100);
  assert.ok(ok(await u.a.get("/returns/purchases/sources?search=Test Ret Supplier")).sources.some((x) => x.id === poId));
});

test("reports: wapsi bikri aur lagat dono se ghatti hai", async () => {
  const pl = async () => ok(await u.a.get(`/reports/profit?from=${day(0)}&to=${day(0)}&groupBy=day`)).totals;
  const v = await pack("Report");
  await buy(v, [{ batchNumber: "RP-1", expiryDate: day(90), quantity: 10 }], { unitPrice: 40 });
  const a = await pl();
  const { invoiceId } = await sell(v, 2);
  const b = await pl();
  assert.equal(Math.round((b.cogs - a.cogs) * 100), 8000);
  const r = ok(await giveBack(u.a, invoiceId, [{ quantity: 2 }], cash), 201).return;
  ok(await u.a.post(`/returns/sales/${r.id}/refund/confirm`, { outcome: "SUCCESS" }));
  const c = await pl();
  assert.equal(Math.round(c.cogs * 100), Math.round(a.cogs * 100));
  assert.ok(Math.abs(c.grossProfit - a.grossProfit) < 0.02, `${c.grossProfit} vs ${a.grossProfit}`);
});
