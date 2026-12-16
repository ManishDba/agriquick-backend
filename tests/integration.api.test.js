// Final integration - asli server + database.
// Profile, address book, health/security headers, aur poora kaam: customer order -> shop -> delivery partner (OTP) -> bill/payment -> review.
// Saath mein shop_id alag-alag: doosri dukan ka admin / doosra customer kuch nahi dekh sakta.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { DOMAIN, cleanup, startServer, sequelize, Shop, Category, createUserWithRole } from "./helpers.js";
import { Product, ProductVariant } from "../src/modules/products/models/index.js";
import { StockItem } from "../src/modules/inventory/models/index.js";
import { CustomerAddress } from "../src/modules/orders/models/index.js";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");

let srv;
let api;
let login;
let shopA;
let shopB;
const u = {};
const ids = {};
let seq = 0;
const rid = () => `test-int-${Date.now()}-${++seq}`;
const as = (cookie) => ({
  cookie,
  get: (p) => api(p, { cookie }),
  post: (p, body) => api(p, { method: "POST", cookie, body }),
  put: (p, body) => api(p, { method: "PUT", cookie, body }),
  patch: (p, body) => api(p, { method: "PATCH", cookie, body }),
  del: (p) => api(p, { method: "DELETE", cookie }),
});
const ADDR = { label: "Ghar", name: "Ramesh Patil", phone: "9822045190", address: "Gat 12, Wagholi", city: "Wagholi", state: "Maharashtra", pincode: "412207" };

before(async () => {
  await cleanup();
  srv = await startServer(5096, { STORAGE_DRIVER: "local", NOTIFY_OTP_EMAIL_PROVIDER: "console", NOTIFY_CONSOLE_QUIET: "true" });
  ({ api, login } = srv);
  shopA = await Shop.create({ name: "Test Shop Int A", slug: "test-shop-int-a", state: "Maharashtra" });
  shopB = await Shop.create({ name: "Test Shop Int B", slug: "test-shop-int-b" });
  const cat = await Category.create({ name: "Test Int Cat", slug: "test-int-cat" });
  const p = await Product.create({ name: "Test Int Urea", slug: "test-int-urea", categoryId: cat.id, unit: "kg", gstRate: 5, taxInclusive: true, shopId: shopA.id });
  ids.product = p.id;
  ids.variant = (await ProductVariant.create({ productId: p.id, shopId: shopA.id, packSize: 45, sku: "TESTINT-45", sellingPrice: 300 })).id;
  await StockItem.create({ shopId: shopA.id, productId: p.id, variantId: ids.variant, quantity: 20 });

  await createUserWithRole(`icust${DOMAIN}`, "CUSTOMER", shopA.id, { name: "Ramesh" });
  await createUserWithRole(`icust2${DOMAIN}`, "CUSTOMER", shopA.id, { phone: "+919822099999" });
  await createUserWithRole(`iadmin${DOMAIN}`, "SHOP_ADMIN", shopA.id);
  await createUserWithRole(`iadminb${DOMAIN}`, "SHOP_ADMIN", shopB.id);
  for (const [k, email] of [["c", "icust"], ["c2", "icust2"], ["a", "iadmin"], ["b", "iadminb"]]) u[k] = as((await login(`${email}${DOMAIN}`)).cookie);

  const partner = (await u.a.post("/delivery/partners", { name: "Int Partner", email: `ipartner${DOMAIN}`, phone: "9822400990", vehicleType: "bike" })).data.partner;
  await u.a.patch(`/delivery/partners/${partner.id}/verification`, { status: "VERIFIED" });
  ids.partner = partner.id;
  u.p = as((await login(`ipartner${DOMAIN}`)).cookie);
});

after(async () => {
  srv?.stop();
  await cleanup();
  await sequelize.close();
});

test("health: /api/health (db, version, no-store) aur /api/health/live; security headers", async () => {
  const res = await fetch(`${srv.base}/health`);
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.status, "ok");
  assert.equal(body.db, "connected");
  assert.ok(typeof body.version === "string" && body.version.length > 0);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.equal(res.headers.get("x-frame-options"), "DENY");
  assert.equal(res.headers.get("x-powered-by"), null);
  const live = await api("/health/live");
  assert.deepEqual([live.status, live.data.status], [200, "alive"]);
});

test("profile: naam/mobile badlo; galat mobile; doosre ka mobile = PHONE_TAKEN; email nahi badalta", async () => {
  let res = await u.c.patch("/auth/me/profile", { name: "Ramesh Patil", phone: "98220 45190" });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.deepEqual([res.data.user.name, res.data.user.phone], ["Ramesh Patil", "+919822045190"]);
  res = await u.c.patch("/auth/me/profile", { phone: "12" });
  assert.deepEqual([res.status, res.data.errors.phone], [400, "PHONE_INVALID"]);
  res = await u.c.patch("/auth/me/profile", { phone: "9822099999" });
  assert.deepEqual([res.status, res.data.code], [409, "PHONE_TAKEN"]);
  res = await u.c.patch("/auth/me/profile", { email: "hack@x.com" });
  assert.equal(res.status, 400);
  assert.equal((await u.c.get("/auth/me")).data.user.email, `icust${DOMAIN}`);
  assert.equal((await api("/auth/me/profile", { method: "PATCH", body: { name: "x" } })).status, 401);
});

test("address book: pehla default; doosra default banao; sirf apne pate; delete par default aage; checkout mein pate", async () => {
  let res = await u.c.post("/orders/addresses", ADDR);
  assert.equal(res.status, 201, JSON.stringify(res.data));
  const first = res.data.address;
  assert.equal(first.isDefault, true);
  res = await u.c.post("/orders/addresses", { ...ADDR, label: "Khet", address: "Survey 44, Lonikand", pincode: "412216" });
  const second = res.data.address;
  assert.equal(second.isDefault, false);

  res = await u.c.post("/orders/addresses", { ...ADDR, pincode: "12", label: "x".repeat(41) });
  assert.equal(res.status, 400);
  assert.equal(res.data.errors.pincode, "PINCODE_INVALID");
  assert.equal(res.data.errors.label, "LABEL_TOO_LONG");

  res = await u.c.patch(`/orders/addresses/${second.id}`, { isDefault: true });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  let list = (await u.c.get("/orders/addresses")).data.addresses;
  assert.deepEqual(list.map((a) => [a.label, a.isDefault]), [["Khet", true], ["Ghar", false]]);

  // checkout: default pata pehle se bhara
  const info = (await u.c.get("/orders/checkout")).data.checkout;
  assert.equal(info.addresses.length, 2);
  assert.equal(info.deliveryAddress.address, "Survey 44, Lonikand");

  // doosra customer / admin nahi chhoo sakte
  assert.equal((await u.c2.patch(`/orders/addresses/${first.id}`, { label: "Mera" })).status, 404);
  assert.equal((await u.c2.del(`/orders/addresses/${first.id}`)).status, 404);
  assert.equal((await u.c2.get("/orders/addresses")).data.addresses.length, 0);
  assert.equal((await u.a.get("/orders/addresses")).status, 403);

  res = await u.c.del(`/orders/addresses/${second.id}`);
  assert.equal(res.status, 200);
  list = (await u.c.get("/orders/addresses")).data.addresses;
  assert.deepEqual(list.map((a) => [a.label, a.isDefault]), [["Ghar", true]]);
});

test("address book: 10 se zyada nahi (ADDRESS_LIMIT)", async () => {
  const user = (await u.c2.get("/auth/me")).data.user;
  await CustomerAddress.bulkCreate(Array.from({ length: 10 }, (_, i) => ({ ...ADDR, label: `L${i}`, userId: user.id, isDefault: i === 0 })));
  const res = await u.c2.post("/orders/addresses", ADDR);
  assert.deepEqual([res.status, res.data.code], [409, "ADDRESS_LIMIT"]);
  await CustomerAddress.destroy({ where: { userId: user.id } });
});

test("poora kaam: order -> confirm (bill) -> partner -> OTP delivery -> payment -> review; dukan B se alag", async () => {
  // Customer: cart -> order (saved pate se delivery)
  await u.c.post("/cart/items", { variantId: ids.variant, quantity: 2 });
  const { addresses } = (await u.c.get("/orders/addresses")).data;
  let res = await u.c.post("/orders", { requestId: rid(), fulfillment: "delivery", deliveryAddress: addresses[0] });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  const orderId = res.data.order.id;
  assert.equal(res.data.order.totals.grandTotal, 600);

  // Shop B ka admin aur doosra customer order nahi dekh sakte
  assert.equal((await u.b.get(`/orders/${orderId}`)).status, 404);
  assert.equal((await u.c2.get(`/orders/${orderId}`)).status, 404);
  assert.equal((await u.b.post(`/orders/${orderId}/status`, { status: "CONFIRMED" })).status, 404);
  assert.equal((await u.b.get("/orders")).data.pagination.total, 0);

  // Shop A: confirm -> bill apne aap
  res = await u.a.post(`/orders/${orderId}/status`, { status: "CONFIRMED" });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const inv = (await u.c.get(`/invoices/order/${orderId}`)).data.invoice;
  assert.equal(inv.status, "ISSUED");
  assert.equal((await u.b.get(`/invoices/${inv.id}`)).status, 404);
  assert.equal((await u.c2.get(`/invoices/${inv.id}`)).status, 404);

  // Partner khud online hota hai (partner panel)
  res = await u.p.patch("/delivery/me/availability", { availability: "AVAILABLE" });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  // Partner: shop B partner assign nahi kar sakta; shop A assign -> partner accept -> READY -> PICKED_UP
  assert.equal((await u.b.put(`/delivery/orders/${orderId}/partner`, { partnerId: ids.partner })).status, 404);
  res = await u.a.put(`/delivery/orders/${orderId}/partner`, { partnerId: ids.partner });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const assignmentId = res.data.assignment.id;
  const mine = (await u.p.get("/delivery/me/assignments")).data;
  assert.ok(JSON.stringify(mine).includes(`"id":${assignmentId}`));
  assert.equal((await u.p.post(`/delivery/me/assignments/${assignmentId}/accept`)).status, 200);
  await u.a.post(`/orders/${orderId}/status`, { status: "READY" });
  res = await u.p.post(`/delivery/me/assignments/${assignmentId}/status`, { status: "PICKED_UP" });
  assert.equal(res.status, 200, JSON.stringify(res.data));

  // OTP sirf customer ko; partner OTP + photo ke saath deliver karta hai
  const otp = (await u.c.get(`/delivery/orders/${orderId}/tracking`)).data.tracking.otp.code;
  assert.equal((await u.p.get(`/delivery/orders/${orderId}/tracking`)).data.tracking.otp, null);
  const form = new FormData();
  for (const [k, v] of Object.entries({ otp, receiverName: "Ramesh Patil", receiverRelation: "SELF" })) form.append(k, v);
  form.append("photos", new Blob([PNG]), "proof.png");
  const conf = await fetch(`${srv.base}/delivery/me/assignments/${assignmentId}/confirm`, { method: "POST", headers: { cookie: u.p.cookie }, body: form });
  assert.equal(conf.status, 201, await conf.text());
  assert.equal((await u.c.get(`/orders/${orderId}`)).data.order.status, "DELIVERED");
  assert.equal((await u.b.get(`/delivery/orders/${orderId}/proof`)).status, 404);

  // Payment: shop B nahi le sakta; shop A cash le -> order paid
  assert.equal((await u.b.post("/payments", { orderId, method: "CASH", amount: 600 })).status, 404);
  res = await u.a.post("/payments", { orderId, method: "CASH", amount: 600 });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  const paid = (await u.c.get(`/payments/order/${orderId}`)).data;
  assert.ok(JSON.stringify(paid).includes('"CASH"'));

  // Review: delivered order ka hi; doosra customer nahi de sakta
  const review = async (who) => {
    const f = new FormData();
    for (const [k, v] of Object.entries({ orderId, productId: ids.product, rating: 5, comment: "Achha maal" })) f.append(k, String(v));
    const r = await fetch(`${srv.base}/reviews`, { method: "POST", headers: { cookie: who.cookie }, body: f });
    return { status: r.status, data: await r.json() };
  };
  assert.notEqual((await review(u.c2)).status, 201);
  const ok = await review(u.c);
  assert.equal(ok.status, 201, JSON.stringify(ok.data));

  // Reports: shop A ko customer dikhta hai, shop B ko nahi
  const today = new Date().toISOString().slice(0, 10);
  const from = new Date(Date.now() - 365 * 86400000).toISOString().slice(0, 10);
  const repA = (await u.a.get(`/reports/customers?from=${from}&to=${today}`)).data;
  const repB = (await u.b.get(`/reports/customers?from=${from}&to=${today}`)).data;
  assert.ok(JSON.stringify(repA).includes("Ramesh Patil"), JSON.stringify(repA).slice(0, 300));
  assert.ok(!JSON.stringify(repB).includes("Ramesh Patil"));
});

test("pahunch: customer admin ke kaam nahi kar sakta; bina login sab 401", async () => {
  assert.equal((await u.c.get("/reports/sales")).status, 403);
  assert.equal((await u.c.post("/delivery/partners", { name: "x" })).status, 403);
  assert.equal((await u.c.get("/audit")).status, 403);
  assert.equal((await u.c.get("/platform/overview")).status, 403);
  assert.equal((await u.a.get("/platform/overview")).status, 403);
  assert.equal((await u.p.get("/reports/sales")).status, 403);
  for (const path of ["/orders", "/invoices", "/payments", "/orders/addresses", "/delivery/me"]) assert.equal((await api(path)).status, 401, path);
  assert.equal((await api("/auth/me", { cookie: "aq_token=bad.token.value" })).status, 401);
});
