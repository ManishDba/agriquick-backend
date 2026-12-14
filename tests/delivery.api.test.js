// Delivery Partner Management (/api/delivery) - asli server + asli database.
// Partner = User (DELIVERY_PARTNER, dohraav nahi), profile, scope (shop / platform), verification, availability,
// photo, order assign, partner khud nikla / pahuncha, availability apne aap, itihaas + performance.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { DOMAIN, cleanup, startServer, sequelize, Shop, Category, User, createUserWithRole } from "./helpers.js";
import { Product, ProductVariant } from "../src/modules/products/models/index.js";
import { StockItem } from "../src/modules/inventory/models/index.js";
import { DeliveryPartner } from "../src/modules/delivery/models/index.js";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");
let srv;
let api;
let login;
let shopA;
let shopB;
let variantId;
let stock;
const u = {};
const ids = {};
let seq = 0;
const rid = () => `test-dlv-${Date.now()}-${++seq}`;
const as = (cookie) => ({
  cookie,
  get: (path) => api(path, { cookie }),
  post: (path, body) => api(path, { method: "POST", cookie, body }),
  put: (path, body) => api(path, { method: "PUT", cookie, body }),
  patch: (path, body) => api(path, { method: "PATCH", cookie, body }),
  del: (path) => api(path, { method: "DELETE", cookie }),
});
const partner = (n, extra = {}) => ({ name: `Raju Partner ${n}`, email: `dp${n}${DOMAIN}`, phone: `98220000${String(n).padStart(2, "0")}`, vehicleType: "bike", vehicleNumber: `MH12AB${1000 + n}`, licenseNumber: `MH1220${n}0001234`, address: "Wagholi, Pune", ...extra });
const order = async (fulfillment = "delivery") => {
  await u.c.post("/cart/items", { variantId, quantity: 1 });
  const addr = { name: "Ramesh", phone: "9822045190", address: "Gat 12", city: "Wagholi", state: "Maharashtra", pincode: "412207" };
  const res = await u.c.post("/orders", { requestId: rid(), fulfillment, ...(fulfillment === "delivery" ? { deliveryAddress: addr } : { billingAddress: addr }) });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return res.data.order.id;
};
const profile = async (id) => (await u.a.get(`/delivery/partners/${id}`)).data.partner;

before(async () => {
  await cleanup();
  srv = await startServer(5078, { STORAGE_DRIVER: "local", DELIVERY_PROOF_REQUIRED: "false" }); // proof ka raasta: proof.api.test
  ({ api, login } = srv);
  shopA = await Shop.create({ name: "Test Shop Dlv A", slug: "test-shop-dlv-a", city: "Pune" });
  shopB = await Shop.create({ name: "Test Shop Dlv B", slug: "test-shop-dlv-b" });
  const cat = await Category.create({ name: "Test Dlv Cat", slug: "test-dlv-cat" });
  const p = await Product.create({ name: "Test Dlv Urea", slug: "test-dlv-urea", categoryId: cat.id, unit: "kg", gstRate: 5, shopId: shopA.id });
  variantId = (await ProductVariant.create({ productId: p.id, shopId: shopA.id, packSize: 45, sku: "TESTDLV-45", sellingPrice: 300 })).id;
  stock = await StockItem.create({ shopId: shopA.id, productId: p.id, variantId, quantity: 50 });
  await createUserWithRole(`cust${DOMAIN}`, "CUSTOMER", shopA.id);
  await createUserWithRole(`admin${DOMAIN}`, "SHOP_ADMIN", shopA.id);
  await createUserWithRole(`adminb${DOMAIN}`, "SHOP_ADMIN", shopB.id);
  await createUserWithRole(`super${DOMAIN}`, "SUPER_ADMIN");
  for (const [k, email] of [["c", "cust"], ["a", "admin"], ["b", "adminb"], ["s", "super"]]) u[k] = as((await login(`${email}${DOMAIN}`)).cookie);
});

after(async () => {
  srv?.stop();
  await cleanup();
  await sequelize.close();
});

test("pahunch: bina login 401; customer 403; platform ko shop chahiye", async () => {
  assert.equal((await api("/delivery/partners")).status, 401);
  assert.equal((await u.c.get("/delivery/partners")).status, 403);
  assert.equal((await u.c.post("/delivery/partners", partner(9))).status, 403);
  assert.equal((await u.s.post("/delivery/partners", partner(9))).data.code, "SHOP_REQUIRED");
});

test("banana: validation; DELIVERY_PARTNER user + profile; email / mobile / gaadi dohraav nahi; shop admin apni shop", async () => {
  let res = await u.a.post("/delivery/partners", { name: "R", phone: "12", email: "x", vehicleType: "plane", vehicleNumber: "123", licenseNumber: "!" });
  assert.deepEqual(res.data.errors, { name: "NAME_INVALID", phone: "PHONE_INVALID", email: "EMAIL_INVALID", vehicleType: "VEHICLE_TYPE_INVALID", vehicleNumber: "VEHICLE_NUMBER_INVALID", licenseNumber: "LICENSE_INVALID" });

  res = await u.a.post("/delivery/partners", { ...partner(1), vehicleNumber: "mh 12 ab 1001", shopId: shopB.id }); // shop admin: shopId bekaar
  assert.equal(res.status, 201, JSON.stringify(res.data));
  const p1 = res.data.partner;
  ids.p1 = p1.id;
  assert.deepEqual([p1.shop.id, p1.status, p1.availability, p1.verificationStatus, p1.vehicleNumber, p1.phone], [shopA.id, "active", "OFFLINE", "PENDING", "MH12AB1001", "+919822000001"]);
  const user = await User.findByPk(p1.id, { include: ["role"] });
  assert.equal(user.role.key, "DELIVERY_PARTNER"); // wahi users table, wahi login

  assert.equal((await u.a.post("/delivery/partners", { ...partner(2), email: `dp1${DOMAIN}` })).data.code, "EMAIL_TAKEN");
  assert.equal((await u.a.post("/delivery/partners", { ...partner(2), phone: "9822000001" })).data.code, "PHONE_TAKEN");
  assert.equal((await u.a.post("/delivery/partners", { ...partner(2), email: `cust${DOMAIN}` })).data.code, "EMAIL_TAKEN"); // customer ko dobara user nahi
  assert.equal((await u.a.post("/delivery/partners", { ...partner(2), vehicleNumber: "MH12AB1001" })).data.errors.vehicleNumber, "VEHICLE_TAKEN");
  ids.p2 = (await u.a.post("/delivery/partners", partner(2))).data.partner.id;
  res = await u.s.post("/delivery/partners", { ...partner(3), shopId: shopB.id });
  assert.equal(res.data.partner.shop.id, shopB.id);
  ids.p3 = res.data.partner.id;
  // Access module se bana partner (profile ke bina) bhi list mein, defaults ke saath
  ids.p4 = (await createUserWithRole(`dp4${DOMAIN}`, "DELIVERY_PARTNER", shopA.id, { name: "Bina Profile" })).id;
});

test("list + profile: shop apne, platform sab (shop filter), filters, availability ginti; badalna (shop sirf platform)", async () => {
  let res = await u.a.get("/delivery/partners");
  assert.deepEqual(res.data.partners.map((p) => p.id).sort(), [ids.p1, ids.p2, ids.p4].sort());
  assert.equal(res.data.partners.find((p) => p.id === ids.p4).verificationStatus, "PENDING");
  assert.deepEqual(res.data.availability, { AVAILABLE: 0, BUSY: 0, OFFLINE: 3 });
  assert.deepEqual((await u.b.get("/delivery/partners")).data.partners.map((p) => p.id), [ids.p3]);
  assert.equal((await u.s.get("/delivery/partners")).data.pagination.total >= 4, true);
  assert.equal((await u.s.get(`/delivery/partners?shopId=${shopB.id}`)).data.pagination.total, 1);
  assert.equal((await u.a.get("/delivery/partners?search=MH12AB1002")).data.partners[0].id, ids.p2);
  assert.equal((await u.a.get("/delivery/partners?availability=GONE")).data.errors.availability, "AVAILABILITY_INVALID");
  assert.equal((await u.b.get(`/delivery/partners/${ids.p1}`)).status, 404);

  res = await u.a.patch(`/delivery/partners/${ids.p1}`, { name: "Raju Pawar", vehicleType: "scooter" });
  assert.deepEqual([res.data.partner.name, res.data.partner.vehicleType], ["Raju Pawar", "scooter"]);
  assert.deepEqual(res.data.partner.performance, { rejected: 0, waiting: 0, acceptanceRate: null, assigned: 0, delivered: 0, active: 0, cancelled: 0, deliveredLast30: 0, deliveredValue: 0, avgDeliveryMinutes: null, successRate: null });
  assert.equal((await u.a.patch(`/delivery/partners/${ids.p1}`, { shopId: shopB.id })).data.code, "PLATFORM_ONLY");
  assert.equal((await u.a.patch(`/delivery/partners/${ids.p1}`, {})).data.errors.body, "UPDATE_EMPTY");
  assert.equal((await u.a.patch(`/delivery/partners/${ids.p4}`, { address: "Lonikand" })).data.partner.address, "Lonikand"); // profile apne aap bana
});

test("verification + availability: verify se pehle available nahi; reject = wajah + offline; photo", async () => {
  assert.equal((await u.a.patch(`/delivery/partners/${ids.p1}/availability`, { availability: "AVAILABLE" })).data.code, "PARTNER_NOT_VERIFIED");
  assert.equal((await u.a.patch(`/delivery/partners/${ids.p2}/verification`, { status: "REJECTED" })).data.errors.note, "REASON_REQUIRED");
  let res = await u.a.patch(`/delivery/partners/${ids.p1}/verification`, { status: "VERIFIED" });
  assert.equal(res.data.partner.verificationStatus, "VERIFIED");
  assert.ok(res.data.partner.verifiedAt);
  assert.equal((await u.a.patch(`/delivery/partners/${ids.p1}/availability`, { availability: "AVAILABLE" })).data.partner.availability, "AVAILABLE");
  res = await u.a.patch(`/delivery/partners/${ids.p2}/verification`, { status: "REJECTED", note: "Licence dhundhla hai" });
  assert.deepEqual([res.data.partner.verificationStatus, res.data.partner.availability, res.data.partner.verificationNote], ["REJECTED", "OFFLINE", "Licence dhundhla hai"]);

  const form = new FormData();
  form.append("photo", new Blob([PNG]), "p.png");
  const up = await fetch(`${srv.base}/delivery/partners/${ids.p1}/photo`, { method: "POST", headers: { cookie: u.a.cookie }, body: form });
  const upData = await up.json();
  assert.equal(up.status, 200, JSON.stringify(upData));
  assert.equal((await fetch(upData.partner.photoUrl)).status, 200);
  assert.equal((await u.a.del(`/delivery/partners/${ids.p1}/photo`)).data.partner.photoUrl, null);
});

test("partner khud: profile, availability (BUSY apne aap), manage nahi", async () => {
  u.p1 = as((await login(`dp1${DOMAIN}`)).cookie);
  let res = await u.p1.get("/delivery/me");
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.partner.id, ids.p1);
  assert.equal((await u.p1.get("/delivery/partners")).status, 403);
  assert.equal((await u.p1.patch("/delivery/me/availability", { availability: "BUSY" })).data.code, "AVAILABILITY_INVALID");
  assert.equal((await u.p1.patch("/delivery/me/availability", { availability: "OFFLINE" })).data.partner.availability, "OFFLINE");
  assert.equal((await u.p1.patch("/delivery/me/availability", { availability: "AVAILABLE" })).data.partner.availability, "AVAILABLE");
  assert.equal((await u.a.get("/delivery/me")).status, 404); // shop admin partner nahi
});

test("assign: niyam, partner apne order dekhe + nikla / pahuncha (stock), availability apne aap, performance", async () => {
  const pickup = await order("pickup");
  assert.equal((await u.a.put(`/delivery/orders/${pickup}/partner`, { partnerId: ids.p1 })).data.code, "ORDER_NOT_DELIVERY");
  const o1 = await order();
  assert.equal((await u.a.put(`/delivery/orders/${o1}/partner`, { partnerId: ids.p1 })).data.code, "ASSIGN_NOT_ALLOWED"); // PENDING
  await u.a.post(`/orders/${o1}/status`, { status: "CONFIRMED" });

  let res = await u.a.get(`/delivery/orders/${o1}/partners`);
  assert.deepEqual(res.data.partners.map((p) => p.id), [ids.p1]); // p2 rejected, p4 pending
  assert.equal((await u.a.put(`/delivery/orders/${o1}/partner`, { partnerId: ids.p2 })).data.code, "PARTNER_NOT_VERIFIED");
  assert.equal((await u.a.put(`/delivery/orders/${o1}/partner`, { partnerId: ids.p3 })).data.code, "PARTNER_INVALID"); // shop B
  assert.equal((await u.b.put(`/delivery/orders/${o1}/partner`, { partnerId: ids.p3 })).status, 404);
  res = await u.a.put(`/delivery/orders/${o1}/partner`, { partnerId: ids.p1 });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal((await profile(ids.p1)).availability, "AVAILABLE"); // jawab ka intezaar (PENDING)
  assert.equal((await u.p1.post(`/delivery/me/orders/${o1}/status`, { status: "OUT_FOR_DELIVERY" })).data.code, "ASSIGNMENT_NOT_ACCEPTED");
  assert.equal((await u.p1.post(`/delivery/me/assignments/${res.data.assignment.id}/accept`)).data.assignment.status, "ACCEPTED");
  assert.equal((await profile(ids.p1)).availability, "BUSY");
  const detail = (await u.c.get(`/orders/${o1}`)).data.order;
  assert.equal(detail.deliveryPartner.id, ids.p1); // customer ko pata
  assert.ok(detail.assignedAt);

  // Partner: apne orders hi
  assert.deepEqual((await u.p1.get("/delivery/me/orders?group=active")).data.orders.map((o) => o.id), [o1]);
  assert.equal((await u.p1.get(`/orders/${o1}`)).status, 200);
  assert.equal((await u.p1.get(`/orders/${pickup}`)).status, 404);
  assert.equal((await u.p1.post(`/delivery/me/orders/${o1}/status`, { status: "OUT_FOR_DELIVERY" })).data.code, "ORDER_NOT_READY"); // abhi READY nahi (tracking: saaf code)
  await u.a.post(`/orders/${o1}/status`, { status: "READY" });
  const before = Number((await stock.reload()).quantity);
  res = await u.p1.post(`/delivery/me/orders/${o1}/status`, { status: "OUT_FOR_DELIVERY", note: "Nikal gaya" });
  assert.equal(res.data.order.status, "OUT_FOR_DELIVERY");
  assert.equal(Number((await stock.reload()).quantity), before - 1); // bikri ek baar
  assert.equal((await u.a.del(`/delivery/orders/${o1}/partner`)).data.code, "ASSIGN_NOT_ALLOWED"); // nikal gaya
  res = await u.p1.post(`/delivery/me/orders/${o1}/status`, { status: "DELIVERED" });
  assert.equal(res.data.order.status, "DELIVERED");
  assert.equal(res.data.order.history.at(-1).by.id, ids.p1);
  assert.equal((await profile(ids.p1)).availability, "AVAILABLE"); // apne aap free

  // Doosra order: assign -> band karna mana -> cancel -> band
  const o2 = await order();
  await u.a.post(`/orders/${o2}/status`, { status: "CONFIRMED" });
  await u.a.put(`/delivery/orders/${o2}/partner`, { partnerId: ids.p1 });
  assert.equal((await u.a.patch(`/delivery/partners/${ids.p1}/status`, { status: "inactive" })).data.code, "PARTNER_HAS_ACTIVE_DELIVERIES");
  await u.a.post(`/orders/${o2}/status`, { status: "CANCELLED", note: "Customer ne mana kiya" });
  const p = await profile(ids.p1);
  assert.equal(p.availability, "AVAILABLE");
  assert.deepEqual([p.performance.assigned, p.performance.delivered, p.performance.cancelled, p.performance.active, p.performance.successRate, p.performance.deliveredValue], [2, 1, 1, 0, 50, 300]);
  assert.equal(typeof p.performance.avgDeliveryMinutes, "number");
  assert.deepEqual((await u.a.get(`/delivery/partners/${ids.p1}/orders?group=delivered`)).data.orders.map((o) => o.id), [o1]);
  assert.equal((await u.a.get(`/delivery/partners/${ids.p1}/orders`)).data.pagination.total, 2);

  res = await u.a.patch(`/delivery/partners/${ids.p1}/status`, { status: "inactive" });
  assert.deepEqual([res.data.partner.status, res.data.partner.availability], ["inactive", "OFFLINE"]);
  assert.equal((await u.p1.get("/delivery/me")).status, 401); // session khatam (access module)
  assert.equal(await DeliveryPartner.count({ where: { userId: ids.p1 } }), 1);
});
