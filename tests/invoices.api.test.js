// Billing & Invoice (/api/invoices) - asli server + asli database.
// Order CONFIRMED par apne aap bill, ek order ka ek bill, CGST/SGST vs IGST, rakam order jaisi, PDF, pahunch, cancel.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { DOMAIN, cleanup, startServer, sequelize, Shop, Category, createUserWithRole } from "./helpers.js";
import { Product, ProductVariant } from "../src/modules/products/models/index.js";
import { StockItem } from "../src/modules/inventory/models/index.js";
import { Invoice, InvoiceItem } from "../src/modules/invoices/models/index.js";
import { financialYear, todayInIndia } from "../src/modules/invoices/services/invoiceMath.js";

let srv;
let api;
let login;
let shopA;
let shopB;
const ids = {};
const u = {};
const FY = financialYear(todayInIndia()).slice(2); // "26-27"

const as = (cookie) => ({
  cookie,
  get: (path) => api(path, { cookie }),
  post: (path, body) => api(path, { method: "POST", cookie, body }),
  patch: (path, body) => api(path, { method: "PATCH", cookie, body }),
});

const ADDRESS = { name: "Ramesh Kulkarni", phone: "9822045190", address: "Gat 12, Wagholi", city: "Wagholi", state: "Maharashtra", pincode: "412207" };
let seq = 0;

/** Cart -> order (API se), id lautao */
const order = async (who, lines, { fulfillment = "pickup", address = ADDRESS } = {}) => {
  for (const [variantId, quantity] of lines) await who.post("/cart/items", { variantId, quantity });
  const body = { requestId: `test-inv-${Date.now()}-${++seq}`, fulfillment, ...(fulfillment === "delivery" ? { deliveryAddress: address } : { billingAddress: address }) };
  const res = await who.post("/orders", body);
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return res.data.order;
};
const confirm = async (id) => {
  const res = await u.a.post(`/orders/${id}/status`, { status: "CONFIRMED" });
  assert.equal(res.status, 200, JSON.stringify(res.data));
};
const pdf = async (cookie, path) => {
  const res = await fetch(`${srv.base}${path}`, { headers: { cookie } });
  return { status: res.status, type: res.headers.get("content-type"), disposition: res.headers.get("content-disposition"), buf: Buffer.from(await res.arrayBuffer()) };
};

before(async () => {
  await cleanup();
  srv = await startServer(5082, { ORDER_DELIVERY_CHARGE: "40" });
  ({ api, login } = srv);
  shopA = await Shop.create({ name: "Test Shop Inv A", slug: "test-shop-inv-a", gstNumber: "27TESTB1234T1Z5", address: "Plot 14, Market Yard", city: "Pune", state: "Maharashtra", pincode: "411037", phone: "+919822011400" });
  shopB = await Shop.create({ name: "Test Shop Inv B", slug: "test-shop-inv-b" });
  const cat = await Category.create({ name: "Test Inv Cat", slug: "test-inv-cat" });
  const make = async (name, shopId, price, gstRate, taxInclusive) => {
    const p = await Product.create({ name, slug: name.toLowerCase().replace(/\s+/g, "-"), categoryId: cat.id, unit: "kg", gstRate, taxInclusive, shopId });
    const v = await ProductVariant.create({ productId: p.id, shopId, packSize: 45, sku: `${name.replace(/\W/g, "").toUpperCase()}-45`, sellingPrice: price });
    await StockItem.create({ shopId: shopA.id, productId: p.id, variantId: v.id, quantity: 100 });
    return v.id;
  };
  ids.urea = await make("Test Inv Urea", null, 300, 5, true); // GST shamil
  ids.dap = await make("Test Inv DAP", shopA.id, 1000, 18, false); // GST upar se

  await createUserWithRole(`cust${DOMAIN}`, "CUSTOMER", shopA.id);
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

test("pahunch: bina login 401; delivery / customer bill nahi bana sakte", async () => {
  assert.equal((await api("/invoices")).status, 401);
  assert.equal((await u.dp.get("/invoices")).status, 403);
  assert.equal((await u.c.post("/invoices", { orderId: 1 })).status, 403);
  assert.equal((await u.a.post("/invoices", { orderId: "x" })).data.errors.orderId, "ORDER_INVALID");
});

test("CONFIRMED par apne aap bill (pickup = shop ka rajya = CGST + SGST); rakam order jaisi", async () => {
  const o = await order(u.c, [[ids.urea, 2], [ids.dap, 1]]);
  assert.equal((await u.c.get(`/invoices/order/${o.id}`)).data.code, "INVOICE_NOT_FOUND"); // PENDING: bill nahi
  assert.equal((await u.a.post("/invoices", { orderId: o.id })).data.code, "INVOICE_NOT_ALLOWED");
  await u.a.patch(`/orders/${o.id}/discount`, { discount: 160 });
  await confirm(o.id);
  assert.equal((await u.a.patch(`/orders/${o.id}/discount`, { discount: 0 })).data.code, "DISCOUNT_NOT_ALLOWED"); // bill ke baad total pakka

  const res = await u.c.get(`/invoices/order/${o.id}`);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const inv = res.data.invoice;
  const ord = (await u.c.get(`/orders/${o.id}`)).data.order;
  assert.equal(inv.invoiceNumber, `INV/${FY}/00001`);
  assert.equal(inv.status, "ISSUED");
  assert.equal(inv.seller.gstNumber, "27TESTB1234T1Z5");
  assert.equal(inv.seller.name, "Test Shop Inv A");
  assert.equal(inv.buyer.name, "Ramesh Kulkarni");
  assert.equal(inv.buyer.email, `cust${DOMAIN}`);
  assert.equal(inv.placeOfSupply, "Maharashtra");
  assert.equal(inv.supplyType, "intra");
  assert.equal(inv.shippingAddress, null);
  assert.equal(inv.order.orderNumber, ord.orderNumber);
  assert.equal(inv.order.paymentStatus, "PENDING"); // order se (payments module)

  // Lines: naam, SKU, maatra, daam, discount, GST, total (order jaisi) + CGST/SGST
  assert.deepEqual(
    inv.items.map((i) => [i.productName, i.sku, i.quantity, i.unitPrice, i.discount, i.taxableAmount, i.cgstAmount, i.sgstAmount, i.igstAmount, i.lineTotal]),
    [
      ["Test Inv Urea", "TESTINVUREA-45", 2, 300, 60, 514.29, 12.86, 12.85, 0, 540],
      ["Test Inv DAP", "TESTINVDAP-45", 1, 1000, 100, 900, 81, 81, 0, 1062],
    ]
  );
  // Totals = order ke totals; CGST + SGST = GST; taxable + GST + charge = grand
  const t = inv.totals;
  assert.deepEqual(
    [t.subtotal, t.discountTotal, t.taxableTotal, t.gstTotal, t.grandTotal],
    [ord.totals.subtotal, ord.totals.discountTotal, ord.totals.taxableTotal, ord.totals.gstTotal, ord.totals.grandTotal]
  );
  assert.equal(Math.round(t.cgstTotal * 100) + Math.round(t.sgstTotal * 100), Math.round(t.gstTotal * 100));
  assert.equal(t.igstTotal, 0);
  assert.equal(Math.round((t.taxableTotal + t.gstTotal + t.deliveryCharge) * 100), Math.round(t.grandTotal * 100));
  assert.equal(inv.amountInWords, "Rupees One Thousand Six Hundred Two Only");
  ids.first = inv;
});

test("ek order ka ek hi bill: dobara / ek saath 3 baar generate -> wahi", async () => {
  const orderId = ids.first.order.id;
  let res = await u.a.post("/invoices", { orderId });
  assert.equal(res.status, 200);
  assert.equal(res.data.created, false);
  assert.equal(res.data.invoice.id, ids.first.id);
  const results = await Promise.all([1, 2, 3].map(() => u.a.post("/invoices", { orderId })));
  assert.ok(results.every((r) => r.data.invoice.id === ids.first.id));
  assert.equal(await Invoice.count({ where: { orderId } }), 1);
  // Shop B ka admin is order ka bill nahi bana / dekh sakta
  assert.equal((await u.b.post("/invoices", { orderId })).data.code, "ORDER_NOT_FOUND");
  assert.equal((await u.b.get(`/invoices/${ids.first.id}`)).status, 404);
});

test("doosre rajya mein ghar delivery -> IGST; delivery charge; agla number", async () => {
  const o = await order(u.c2, [[ids.dap, 2]], { fulfillment: "delivery", address: { ...ADDRESS, state: "Karnataka", city: "Belagavi", pincode: "590001" } });
  await confirm(o.id);
  const inv = (await u.c2.get(`/invoices/order/${o.id}`)).data.invoice;
  assert.equal(inv.invoiceNumber, `INV/${FY}/00002`);
  assert.equal(inv.supplyType, "inter");
  assert.equal(inv.placeOfSupply, "Karnataka");
  assert.equal(inv.shippingAddress.city, "Belagavi");
  assert.deepEqual([inv.items[0].cgstAmount, inv.items[0].sgstAmount, inv.items[0].igstAmount], [0, 0, 360]);
  assert.deepEqual(inv.totals, { subtotal: 2000, discountTotal: 0, taxableTotal: 2000, cgstTotal: 0, sgstTotal: 0, igstTotal: 360, gstTotal: 360, deliveryCharge: 40, grandTotal: 2400 });
  ids.inter = inv;
});

test("dekhna: customer sirf apne, shop admin apni shop ke (jod ke saath), platform shop filter", async () => {
  assert.equal((await u.c2.get(`/invoices/${ids.first.id}`)).status, 404);
  assert.equal((await u.c.get(`/invoices/${ids.first.id}`)).status, 200);
  assert.deepEqual((await u.c.get("/invoices")).data.invoices.map((i) => i.id), [ids.first.id]);

  let res = await u.a.get("/invoices");
  assert.equal(res.status, 200);
  assert.equal(res.data.pagination.total, 2);
  assert.deepEqual(res.data.summary, { count: 2, taxable: 3414.29, gst: 547.71, total: 4002 });
  assert.equal((await u.a.get("/invoices?supplyType=inter")).data.invoices[0].id, ids.inter.id);
  assert.equal((await u.a.get(`/invoices?search=${encodeURIComponent("00002")}`)).data.invoices.length, 1);
  assert.equal((await u.a.get(`/invoices?search=${encodeURIComponent(ids.first.order.orderNumber)}`)).data.invoices[0].id, ids.first.id);
  assert.equal((await u.a.get("/invoices?search=ramesh")).data.pagination.total, 2);
  assert.equal((await u.a.get("/invoices?status=VOID")).data.errors.status, "STATUS_INVALID");
  assert.equal((await u.b.get("/invoices")).data.pagination.total, 0);
  assert.equal((await u.s.get(`/invoices?shopId=${shopA.id}`)).data.pagination.total, 2);
  assert.equal((await u.s.get(`/invoices?shopId=${shopB.id}`)).data.pagination.total, 0);
});

test("PDF: inline / download, asli PDF, sirf pahunch wale", async () => {
  let res = await pdf(u.c.cookie, `/invoices/${ids.first.id}/pdf`);
  assert.equal(res.status, 200);
  assert.equal(res.type, "application/pdf");
  assert.match(res.disposition, /^inline; filename="INV-\d\d-\d\d-00001\.pdf"$/);
  assert.equal(res.buf.subarray(0, 5).toString(), "%PDF-");
  assert.ok(res.buf.toString("latin1").includes(`(Invoice INV/${FY}/00001)`));
  res = await pdf(u.a.cookie, `/invoices/${ids.inter.id}/pdf?download=1`);
  assert.match(res.disposition, /^attachment; /);
  assert.equal(res.buf.subarray(0, 5).toString(), "%PDF-");
  assert.equal((await pdf(u.c2.cookie, `/invoices/${ids.first.id}/pdf`)).status, 404);
  assert.equal((await pdf(u.dp.cookie, `/invoices/${ids.first.id}/pdf`)).status, 403);
});

test("bulk PDF: filter ke saare bill ek file mein; apni shop / platform; customer nahi", async () => {
  const titles = (r) => r.buf.toString("latin1");
  let res = await pdf(u.a.cookie, "/invoices/pdf?download=1");
  assert.equal(res.status, 200);
  assert.equal(res.type, "application/pdf");
  assert.equal(res.disposition, 'attachment; filename="invoices-2.pdf"');
  assert.ok(titles(res).includes("(Invoices \\(2\\))"));
  assert.equal(titles(res).match(/\/Type \/Page\b(?!s)/g).length, 2); // har bill apna page
  // Wahi filters jo list mein
  assert.match((await pdf(u.a.cookie, "/invoices/pdf?supplyType=inter&page=9&limit=1")).disposition, /^inline; filename="invoices-1\.pdf"/);
  assert.match((await pdf(u.s.cookie, `/invoices/pdf?shopId=${shopA.id}`)).disposition, /invoices-2/);
  // Doosri shop ka admin shopId dekar bhi nahi; khaali -> 404
  let bad = await u.b.get(`/invoices/pdf?shopId=${shopA.id}`);
  assert.equal(bad.status, 404);
  assert.equal(bad.data.code, "INVOICES_EMPTY");
  assert.equal((await u.a.get("/invoices/pdf?from=kal")).data.errors.from, "DATE_INVALID");
  assert.equal((await u.c.get("/invoices/pdf")).status, 403);
  assert.equal((await u.dp.get("/invoices/pdf")).status, 403);
  assert.equal((await api("/invoices/pdf")).status, 401);
});

test("order cancel -> bill void (number bacha); purane order ka bill haath se", async () => {
  const o = await order(u.c, [[ids.urea, 1]]);
  await confirm(o.id);
  let inv = (await u.c.get(`/invoices/order/${o.id}`)).data.invoice;
  assert.equal(inv.invoiceNumber, `INV/${FY}/00003`);
  await u.a.post(`/orders/${o.id}/status`, { status: "CANCELLED", note: "Stock kharab" });
  inv = (await u.c.get(`/invoices/${inv.id}`)).data.invoice;
  assert.equal(inv.status, "CANCELLED");
  assert.equal(inv.cancelReason, "Stock kharab");
  assert.equal((await pdf(u.c.cookie, `/invoices/${inv.id}/pdf`)).status, 200);
  assert.equal((await u.a.get("/invoices?status=CANCELLED")).data.invoices[0].id, inv.id);
  assert.equal((await u.a.get("/invoices")).data.summary.count, 2); // jod mein void nahi

  // Module aane se pehle confirm hua order (bill nahi): haath se -> 201, agla number
  const old = await order(u.c2, [[ids.urea, 1]]);
  await confirm(old.id);
  const auto = await Invoice.findOne({ where: { orderId: old.id } });
  await InvoiceItem.destroy({ where: { invoiceId: auto.id } });
  await auto.destroy();
  const res = await u.a.post("/invoices", { orderId: old.id });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  assert.equal(res.data.created, true);
  assert.equal(res.data.invoice.invoiceNumber, `INV/${FY}/00005`); // 00004 hata diya gaya tha (number dobara nahi)
});
