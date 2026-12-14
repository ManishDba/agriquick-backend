// Delivery Tracking (/api/delivery/me/assignments/:id/status, /me/location*, /orders/:orderId/tracking, drop-location)
// - asli server + database. Kadam (ASSIGNED .. DELIVERED / FAILED), itihaas, live GPS sahmati ke saath,
// customer ki tracking + ghar ki location, fail par stock wapas, shop ka seedha badlaav, purana rasta, pahunch.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { DOMAIN, cleanup, startServer, sequelize, Shop, Category, createUserWithRole } from "./helpers.js";
import { Product, ProductVariant } from "../src/modules/products/models/index.js";
import { StockItem, StockMovement } from "../src/modules/inventory/models/index.js";
import { OrderAssignment, DeliveryPartner, DeliveryLocation, DeliveryEvent } from "../src/modules/delivery/models/index.js";
import { purgeLocations } from "../src/modules/delivery/services/tracking.service.js";
import { Order } from "../src/modules/orders/models/index.js";
import { Notification } from "../src/modules/notifications/index.js";

let srv;
let api;
let login;
let shopA;
let shopB;
let variantId;
const u = {};
const ids = {};
let seq = 0;
const rid = () => `test-trk-${Date.now()}-${++seq}`;
const as = (cookie) => ({
  get: (path) => api(path, { cookie }),
  post: (path, body) => api(path, { method: "POST", cookie, body }),
  put: (path, body) => api(path, { method: "PUT", cookie, body }),
  patch: (path, body) => api(path, { method: "PATCH", cookie, body }),
  del: (path) => api(path, { method: "DELETE", cookie }),
});
const newOrder = async () => {
  await u.c.post("/cart/items", { variantId, quantity: 1 });
  const addr = { name: "Ramesh", phone: "9822045190", address: "Gat 12", city: "Wagholi", state: "Maharashtra", pincode: "412207" };
  const res = await u.c.post("/orders", { requestId: rid(), fulfillment: "delivery", deliveryAddress: addr });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  await u.a.post(`/orders/${res.data.order.id}/status`, { status: "CONFIRMED" });
  return res.data.order.id;
};
const ready = (orderId) => u.a.post(`/orders/${orderId}/status`, { status: "READY" });
/** Order -> p1 ko diya + p1 ne maana; assignment id */
const assignAccepted = async (orderId, partner = "p1") => {
  const res = await u.a.put(`/delivery/orders/${orderId}/partner`, { partnerId: ids[partner] });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal((await u[partner].post(`/delivery/me/assignments/${res.data.assignment.id}/accept`)).status, 200);
  return res.data.assignment.id;
};
const step = (assignmentId, body, who = u.p1) => who.post(`/delivery/me/assignments/${assignmentId}/status`, body);
const track = (orderId, who) => who.get(`/delivery/orders/${orderId}/tracking`);
const stock = () => StockItem.findOne({ where: { shopId: shopA.id, variantId } });
const custNotes = () => Notification.findAll({ where: { userId: ids.cust, type: "delivery.status" }, order: [["id", "ASC"]] });

before(async () => {
  await cleanup();
  srv = await startServer(5079, { DELIVERY_PROOF_REQUIRED: "false" }); // OTP / proof ke saath pahunchna: proof.api.test
  ({ api, login } = srv);
  shopA = await Shop.create({ name: "Test Shop Trk A", slug: "test-shop-trk-a", phone: "+919822000111" });
  shopB = await Shop.create({ name: "Test Shop Trk B", slug: "test-shop-trk-b" });
  const cat = await Category.create({ name: "Test Trk Cat", slug: "test-trk-cat" });
  const p = await Product.create({ name: "Test Trk DAP", slug: "test-trk-dap", categoryId: cat.id, unit: "kg", gstRate: 5, shopId: shopA.id });
  variantId = (await ProductVariant.create({ productId: p.id, shopId: shopA.id, packSize: 50, sku: "TESTTRK-50", sellingPrice: 1350 })).id;
  await StockItem.create({ shopId: shopA.id, productId: p.id, variantId, quantity: 100 });
  await createUserWithRole(`tcust${DOMAIN}`, "CUSTOMER", shopA.id);
  await createUserWithRole(`tcust2${DOMAIN}`, "CUSTOMER", shopA.id);
  await createUserWithRole(`tadmin${DOMAIN}`, "SHOP_ADMIN", shopA.id, { name: "Shop Admin Trk" });
  await createUserWithRole(`tadminb${DOMAIN}`, "SHOP_ADMIN", shopB.id);
  for (const [k, email] of [["c", "tcust"], ["c2", "tcust2"], ["a", "tadmin"], ["b", "tadminb"]]) u[k] = as((await login(`${email}${DOMAIN}`)).cookie);
  ids.cust = (await u.c.get("/auth/me")).data.user.id;
  const mk = async (n) => {
    const id = (await u.a.post("/delivery/partners", { name: `Trk Partner ${n}`, email: `tp${n}${DOMAIN}`, phone: `98223000${n}0`, vehicleType: "bike", vehicleNumber: `MH12TK00${n}0` })).data.partner.id;
    await u.a.patch(`/delivery/partners/${id}/verification`, { status: "VERIFIED" });
    await u.a.patch(`/delivery/partners/${id}/availability`, { availability: "AVAILABLE" });
    return id;
  };
  ids.p1 = await mk(1);
  ids.p2 = await mk(2);
  u.p1 = as((await login(`tp1${DOMAIN}`)).cookie);
  u.p2 = as((await login(`tp2${DOMAIN}`)).cookie);
});

after(async () => {
  srv?.stop();
  await cleanup();
  await sequelize.close();
});

test("pahunch: bina login 401; doosra customer / doosri shop / jise mila nahi -> 404; customer kadam nahi laga sakta", async () => {
  ids.o1 = await newOrder();
  assert.equal((await api(`/delivery/orders/${ids.o1}/tracking`)).status, 401);
  assert.equal((await track(ids.o1, u.c)).status, 200);
  assert.equal((await track(ids.o1, u.a)).status, 200);
  assert.equal((await track(ids.o1, u.c2)).status, 404);
  assert.equal((await track(ids.o1, u.b)).status, 404);
  assert.equal((await track(ids.o1, u.p1)).status, 404); // abhi mila nahi
  assert.equal((await u.c.post("/delivery/me/assignments/1/status", { status: "PICKED_UP" })).status, 403);
  assert.equal((await u.c.post("/delivery/me/location", { lat: 18.5, lng: 73.9 })).status, 403);
  assert.equal((await u.p1.put(`/delivery/orders/${ids.o1}/drop-location`, { lat: 18.5, lng: 73.9 })).status, 404); // sirf customer (apna order)
});

test("assign + accept: itihaas (ASSIGNED customer ko nahi dikhta), customer ko suchna; maanne se pehle kadam nahi", async () => {
  const res = await u.a.put(`/delivery/orders/${ids.o1}/partner`, { partnerId: ids.p1, note: "Gate 2" });
  ids.a1 = res.data.assignment.id;
  assert.equal(res.data.assignment.deliveryStatus, "ASSIGNED");
  let t = (await track(ids.o1, u.c)).data.tracking;
  assert.deepEqual([t.delivery, t.timeline.length, t.viewer], [null, 0, "customer"]); // jawab baaki: customer ko nahi
  t = (await track(ids.o1, u.a)).data.tracking;
  assert.deepEqual(t.timeline.map((e) => [e.status, e.note, e.by.name]), [["ASSIGNED", "Gate 2", "Shop Admin Trk"]]);

  assert.equal((await step(ids.a1, { status: "PICKED_UP" })).data.code, "ASSIGNMENT_NOT_ACCEPTED");
  assert.equal((await u.p1.post(`/delivery/me/assignments/${ids.a1}/accept`)).status, 200);
  t = (await track(ids.o1, u.c)).data.tracking;
  assert.deepEqual([t.delivery.deliveryStatus, t.delivery.partner.name, t.delivery.partner.vehicleNumber, t.liveState], ["ACCEPTED", "Trk Partner 1", "MH12TK0010", "not_started"]);
  assert.deepEqual(t.timeline.map((e) => [e.status, e.by.isPartner]), [["ACCEPTED", true]]);
  assert.equal(t.order.contactPhone, undefined); // customer ko apna hi number dobara nahi
  assert.equal(t.order.shop.name, "Test Shop Trk A");
  const n = await custNotes();
  assert.deepEqual([n.length, n[0].data.status, n[0].link], [1, "ACCEPTED", `/dashboard/orders/track?id=${ids.o1}`]);
  // Partner ab dekh sakta hai
  assert.equal((await track(ids.o1, u.p1)).data.tracking.viewer, "partner");
  assert.equal((await track(ids.o1, u.p2)).status, 404);
});

test("jaanch: galat status / fail bina wajah / OTHER bina note / galat GPS -> 400; galat kram / order taiyar nahi -> 409", async () => {
  assert.equal((await step(ids.a1, { status: "SHIPPED" })).data.errors.status, "STATUS_INVALID");
  assert.equal((await step(ids.a1, { status: "FAILED" })).data.errors.reason, "FAILURE_REASON_REQUIRED");
  assert.equal((await step(ids.a1, { status: "FAILED", reason: "ALIENS" })).data.errors.reason, "FAILURE_REASON_INVALID");
  assert.equal((await step(ids.a1, { status: "FAILED", reason: "OTHER" })).data.errors.note, "REASON_REQUIRED");
  assert.equal((await step(ids.a1, { status: "PICKED_UP", lat: 95, lng: 73 })).data.errors.location, "LOCATION_INVALID");
  assert.equal((await step(ids.a1, { status: "IN_TRANSIT" })).data.code, "DELIVERY_STATUS_NOT_ALLOWED");
  assert.equal((await step(ids.a1, { status: "PICKED_UP" })).data.code, "ORDER_NOT_READY"); // abhi CONFIRMED
  assert.equal((await step(ids.a1, { status: "PICKED_UP" }, u.p2)).status, 404); // doosre ka
});

test("GPS sahmati: bina sahmati ping nahi; chalu -> ping (jaldi-jaldi wala chhoda); profile mein sahmati ka samay", async () => {
  assert.equal((await u.p1.post("/delivery/me/location", { lat: 18.52, lng: 73.85 })).data.code, "LOCATION_CONSENT_REQUIRED");
  assert.equal((await u.p1.patch("/delivery/me/location-sharing", { enabled: "yes" })).status, 400);
  let res = await u.p1.patch("/delivery/me/location-sharing", { enabled: true });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.partner.locationSharing, true);
  assert.ok(res.data.partner.locationConsentAt);
  assert.equal((await u.p1.post("/delivery/me/location", { lat: 18.52 })).data.errors.location, "LOCATION_INVALID");
  res = await u.p1.post("/delivery/me/location", { lat: 18.52, lng: 73.85, accuracy: 12, speed: 0 });
  assert.deepEqual([res.status, res.data.saved], [200, true]);
  res = await u.p1.post("/delivery/me/location", { lat: 18.521, lng: 73.851 });
  assert.equal(res.data.saved, false); // 10 sec ke andar
  assert.equal(await DeliveryLocation.count({ where: { partnerId: ids.p1 } }), 1);
  // Bina chalu delivery ke ping nahi (p2)
  await u.p2.patch("/delivery/me/location-sharing", { enabled: true });
  assert.equal((await u.p2.post("/delivery/me/location", { lat: 18.5, lng: 73.8 })).data.code, "NO_ACTIVE_DELIVERY");
});

test("PICKED_UP: order OUT_FOR_DELIVERY + stock bika; customer ko live location + raasta; kadam ki location sirf shop ko", async () => {
  await ready(ids.o1);
  const before = await stock();
  await DeliveryLocation.update({ recordedAt: new Date(Date.now() - 60_000) }, { where: { partnerId: ids.p1 } }); // throttle ke bahar
  const res = await step(ids.a1, { status: "PICKED_UP", note: "2 bags", lat: 18.5204, lng: 73.8567, accuracy: 8 });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.tracking.delivery.deliveryStatus, "PICKED_UP");
  const order = await Order.findByPk(ids.o1);
  assert.deepEqual([order.status, order.stockDeducted], ["OUT_FOR_DELIVERY", true]);
  const after = await stock();
  assert.deepEqual([Number(after.quantity), Number(after.reserved)], [Number(before.quantity) - 1, Number(before.reserved) - 1]);

  let t = (await track(ids.o1, u.c)).data.tracking;
  assert.equal(t.liveState, "live");
  assert.deepEqual([t.live.lat, t.live.lng, t.live.stale], [18.5204, 73.8567, false]);
  assert.ok(t.trail.length >= 1);
  assert.equal(t.delivery.partner.phone, "+919822300010"); // raste mein customer ko number
  assert.equal(t.timeline.at(-1).location, undefined); // customer ko kadam ki location nahi
  t = (await track(ids.o1, u.a)).data.tracking;
  assert.deepEqual(t.timeline.at(-1).location, { lat: 18.5204, lng: 73.8567 });
  assert.equal(t.order.contactPhone, "+919822045190");
});

test("ghar ki location (customer ki marzi): lagana / hatana; partner ko dikhti; doosra customer nahi", async () => {
  assert.equal((await u.c.put(`/delivery/orders/${ids.o1}/drop-location`, { lat: 200, lng: 73 })).status, 400);
  assert.equal((await u.c2.put(`/delivery/orders/${ids.o1}/drop-location`, { lat: 18.6, lng: 73.9 })).status, 404);
  let res = await u.c.put(`/delivery/orders/${ids.o1}/drop-location`, { lat: 18.6012, lng: 73.9123, accuracy: 20 });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.deepEqual([res.data.tracking.drop.lat, res.data.tracking.drop.lng, res.data.tracking.canShareDrop], [18.6012, 73.9123, true]);
  assert.equal((await track(ids.o1, u.p1)).data.tracking.drop.lat, 18.6012);
  assert.equal((await track(ids.o1, u.a)).data.tracking.drop.lng, 73.9123);
  res = await u.c.del(`/delivery/orders/${ids.o1}/drop-location`);
  assert.equal(res.data.tracking.drop, null);
  await u.c.put(`/delivery/orders/${ids.o1}/drop-location`, { lat: 18.6012, lng: 73.9123 }); // phir se (aage ke liye)
});

test("IN_TRANSIT -> ARRIVING -> DELIVERED: order pahuncha, assignment COMPLETED, partner free, live band; har kadam ki suchna", async () => {
  assert.equal((await step(ids.a1, { status: "IN_TRANSIT" })).status, 200);
  assert.equal((await step(ids.a1, { status: "ARRIVING", note: "5 min" })).status, 200);
  assert.equal((await step(ids.a1, { status: "PICKED_UP" })).data.code, "DELIVERY_STATUS_NOT_ALLOWED"); // peeche nahi
  const res = await step(ids.a1, { status: "DELIVERED", note: "Handed to Ramesh" });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const t = res.data.tracking;
  assert.deepEqual([t.order.status, t.delivery.status, t.delivery.deliveryStatus, t.liveState, t.live], ["DELIVERED", "COMPLETED", "DELIVERED", "finished", null]);
  assert.deepEqual(t.timeline.map((e) => e.status), ["ASSIGNED", "ACCEPTED", "PICKED_UP", "IN_TRANSIT", "ARRIVING", "DELIVERED"]);
  assert.ok(t.timeline.every((e) => e.at && e.by));
  assert.equal(await DeliveryEvent.count({ where: { orderId: ids.o1, status: "DELIVERED" } }), 1); // listener ne dohraya nahi
  assert.equal((await DeliveryPartner.findByPk(ids.p1)).availability, "AVAILABLE");
  assert.equal((await Order.findByPk(ids.o1)).status, "DELIVERED");
  assert.deepEqual((await custNotes()).map((n) => n.data.status), ["ACCEPTED", "PICKED_UP", "IN_TRANSIT", "ARRIVING", "DELIVERED"]);
  assert.equal((await step(ids.a1, { status: "DELIVERED" })).data.code, "ASSIGNMENT_NOT_ACCEPTED");
  const ct = (await track(ids.o1, u.c)).data.tracking;
  assert.deepEqual([ct.canShareDrop, ct.delivery.partner.phone], [false, null]); // khatam: number nahi
  assert.equal((await u.c.put(`/delivery/orders/${ids.o1}/drop-location`, { lat: 18.6, lng: 73.9 })).data.code, "ORDER_CLOSED");
});

test("FAILED: wajah ke saath; maal wapas (stock + reserve), order READY + khaali, shop ko suchna, board par 'fail'; doosre ko dena", async () => {
  ids.o2 = await newOrder();
  ids.a2 = await assignAccepted(ids.o2);
  await ready(ids.o2);
  const start = await stock();
  await step(ids.a2, { status: "PICKED_UP" });
  let res = await step(ids.a2, { status: "FAILED", reason: "CUSTOMER_UNAVAILABLE", note: "Phone band" });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const t = res.data.tracking;
  assert.deepEqual([t.delivery.status, t.delivery.deliveryStatus, t.delivery.failureReason, t.delivery.failureNote], ["FAILED", "FAILED", "CUSTOMER_UNAVAILABLE", "Phone band"]);
  assert.equal(t.timeline.at(-1).reason, "CUSTOMER_UNAVAILABLE");
  const order = await Order.findByPk(ids.o2);
  assert.deepEqual([order.status, order.stockDeducted, order.deliveryPartnerId], ["READY", false, null]);
  const end = await stock();
  assert.deepEqual([Number(end.quantity), Number(end.reserved)], [Number(start.quantity), Number(start.reserved)]); // jaisa tha
  assert.equal(await StockMovement.count({ where: { referenceType: "order", referenceId: ids.o2, reason: "delivery_failed" } }), 1);
  assert.equal((await DeliveryPartner.findByPk(ids.p1)).availability, "AVAILABLE");
  assert.equal(await Notification.count({ where: { type: "delivery.failed" } }), 1);
  assert.equal((await custNotes()).at(-1).data.reason, "CUSTOMER_UNAVAILABLE");

  const board = (await u.a.get("/delivery/assignments/board")).data.board;
  const row = board.unassigned.find((o) => o.id === ids.o2);
  assert.deepEqual([row.lastRejection.type, row.lastRejection.failureReason, row.lastRejection.reason], ["failed", "CUSTOMER_UNAVAILABLE", "Phone band"]);

  // Doosra partner: naya assignment; jab tak woh maane, customer ko pichhla (fail) dikhta hai
  res = await u.a.put(`/delivery/orders/${ids.o2}/partner`, { partnerId: ids.p2 });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal((await track(ids.o2, u.c)).data.tracking.delivery.status, "FAILED");
  await u.p2.post(`/delivery/me/assignments/${res.data.assignment.id}/accept`);
  assert.equal((await track(ids.o2, u.c)).data.tracking.delivery.partner.name, "Trk Partner 2");
  assert.equal((await track(ids.o2, u.p1)).data.tracking.delivery.status, "FAILED"); // p1 ko sirf apna
  // Ab cancel bhi ho sakta hai (READY tak) -> stock wapas
  assert.equal((await u.a.post(`/orders/${ids.o2}/cancel`, { reason: "Customer ne mana kiya" })).status, 200);
  const fin = await stock();
  assert.equal(Number(fin.reserved), Number(start.reserved) - 1);
});

test("shop ne seedha nikala / pahunchaya: delivery haalat bhi (PICKED_UP / DELIVERED, 'Marked by shop')", async () => {
  ids.o3 = await newOrder();
  ids.a3 = await assignAccepted(ids.o3);
  await ready(ids.o3);
  assert.equal((await u.a.post(`/orders/${ids.o3}/status`, { status: "OUT_FOR_DELIVERY" })).status, 200);
  let a = await OrderAssignment.findByPk(ids.a3);
  assert.equal(a.deliveryStatus, "PICKED_UP");
  assert.equal((await step(ids.a3, { status: "ARRIVING" })).status, 200); // partner aage chala sakta hai
  assert.equal((await u.a.post(`/orders/${ids.o3}/status`, { status: "DELIVERED" })).status, 200);
  a = await OrderAssignment.findByPk(ids.a3);
  assert.deepEqual([a.status, a.deliveryStatus], ["COMPLETED", "DELIVERED"]);
  const ev = await DeliveryEvent.findAll({ where: { orderId: ids.o3 }, order: [["id", "ASC"]] });
  assert.deepEqual(ev.map((e) => [e.status, e.note]), [["ASSIGNED", null], ["ACCEPTED", null], ["PICKED_UP", "Marked by shop"], ["ARRIVING", null], ["DELIVERED", "Marked by shop"]]);
});

test("purana rasta (/me/orders/:id/status) naye kadmon par chalta hai", async () => {
  ids.o4 = await newOrder();
  ids.a4 = await assignAccepted(ids.o4);
  await ready(ids.o4);
  let res = await u.p1.post(`/delivery/me/orders/${ids.o4}/status`, { status: "OUT_FOR_DELIVERY" });
  assert.deepEqual([res.status, res.data.order.status], [200, "OUT_FOR_DELIVERY"]);
  assert.equal((await OrderAssignment.findByPk(ids.a4)).deliveryStatus, "PICKED_UP");
  res = await u.p1.post(`/delivery/me/orders/${ids.o4}/status`, { status: "DELIVERED" });
  assert.deepEqual([res.status, res.data.order.status], [200, "DELIVERED"]);
});

test("sahmati band -> location turant mitti, customer ko 'sharing_off'; purani location (24 ghante) safai", async () => {
  ids.o5 = await newOrder();
  ids.a5 = await assignAccepted(ids.o5);
  await ready(ids.o5);
  await DeliveryLocation.destroy({ where: { partnerId: ids.p1 } });
  await step(ids.a5, { status: "PICKED_UP", lat: 18.5, lng: 73.8 });
  assert.equal((await track(ids.o5, u.c)).data.tracking.liveState, "live");
  const res = await u.p1.patch("/delivery/me/location-sharing", { enabled: false });
  assert.deepEqual([res.data.partner.locationSharing, res.data.partner.locationConsentAt], [false, null]);
  assert.equal(await DeliveryLocation.count({ where: { partnerId: ids.p1 } }), 0);
  const t = (await track(ids.o5, u.c)).data.tracking;
  assert.deepEqual([t.liveState, t.live], ["sharing_off", null]);
  // Bina sahmati kadam par bheji location chhod di jaati hai
  await step(ids.a5, { status: "IN_TRANSIT", lat: 18.51, lng: 73.81 });
  assert.equal(await DeliveryLocation.count({ where: { partnerId: ids.p1 } }), 0);
  assert.equal((await DeliveryEvent.findOne({ where: { assignmentId: ids.a5, status: "IN_TRANSIT" } })).lat, null);

  await DeliveryLocation.create({ partnerId: ids.p2, lat: 18.4, lng: 73.7, recordedAt: new Date(Date.now() - 2 * 86_400_000) });
  const fresh = await DeliveryLocation.create({ partnerId: ids.p2, lat: 18.4, lng: 73.7, recordedAt: new Date() });
  const { pings } = await purgeLocations();
  assert.ok(pings >= 1);
  assert.deepEqual((await DeliveryLocation.findAll({ where: { partnerId: ids.p2 } })).map((l) => l.id), [fresh.id]);
});
