// Order Assignment (/api/delivery/assignments + orders/:id/partner + /me/assignments) - asli server + database.
// Board (khaali / intezaar / maane), assign + reassign, duplicate nahi (ek saath bhi), capacity, accept / reject,
// suchnayein, itihaas, order cancel / pahuncha par assignment, availability, pahunch.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { DOMAIN, cleanup, startServer, sequelize, Shop, Category, createUserWithRole } from "./helpers.js";
import { Product, ProductVariant } from "../src/modules/products/models/index.js";
import { StockItem } from "../src/modules/inventory/models/index.js";
import { OrderAssignment, DeliveryPartner } from "../src/modules/delivery/models/index.js";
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
const rid = () => `test-asg-${Date.now()}-${++seq}`;
const as = (cookie) => ({
  cookie,
  get: (path) => api(path, { cookie }),
  post: (path, body) => api(path, { method: "POST", cookie, body }),
  put: (path, body) => api(path, { method: "PUT", cookie, body }),
  patch: (path, body) => api(path, { method: "PATCH", cookie, body }),
  del: (path) => api(path, { method: "DELETE", cookie }),
});
const newOrder = async (fulfillment = "delivery", confirm = true) => {
  await u.c.post("/cart/items", { variantId, quantity: 1 });
  const addr = { name: "Ramesh", phone: "9822045190", address: "Gat 12", city: "Wagholi", state: "Maharashtra", pincode: "412207" };
  const res = await u.c.post("/orders", { requestId: rid(), fulfillment, ...(fulfillment === "delivery" ? { deliveryAddress: addr } : { billingAddress: addr }) });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  if (confirm) await u.a.post(`/orders/${res.data.order.id}/status`, { status: "CONFIRMED" });
  return res.data.order.id;
};
const assign = (orderId, partnerId, who = u.a) => who.put(`/delivery/orders/${orderId}/partner`, { partnerId });
const availability = async (id) => (await DeliveryPartner.findByPk(id)).availability;
const notes = (userId, type) => Notification.findAll({ where: { userId, ...(type ? { type } : {}) }, order: [["id", "ASC"]] });

before(async () => {
  await cleanup();
  srv = await startServer(5077, { DELIVERY_MAX_ACTIVE: "2", DELIVERY_PROOF_REQUIRED: "false" }); // proof: proof.api.test
  ({ api, login } = srv);
  shopA = await Shop.create({ name: "Test Shop Asg A", slug: "test-shop-asg-a" });
  shopB = await Shop.create({ name: "Test Shop Asg B", slug: "test-shop-asg-b" });
  const cat = await Category.create({ name: "Test Asg Cat", slug: "test-asg-cat" });
  const p = await Product.create({ name: "Test Asg Urea", slug: "test-asg-urea", categoryId: cat.id, unit: "kg", gstRate: 5, shopId: shopA.id });
  variantId = (await ProductVariant.create({ productId: p.id, shopId: shopA.id, packSize: 45, sku: "TESTASG-45", sellingPrice: 300 })).id;
  await StockItem.create({ shopId: shopA.id, productId: p.id, variantId, quantity: 100 });
  await createUserWithRole(`cust${DOMAIN}`, "CUSTOMER", shopA.id);
  await createUserWithRole(`admin${DOMAIN}`, "SHOP_ADMIN", shopA.id, { name: "Shop Admin A" });
  await createUserWithRole(`adminb${DOMAIN}`, "SHOP_ADMIN", shopB.id);
  for (const [k, email] of [["c", "cust"], ["a", "admin"], ["b", "adminb"]]) u[k] = as((await login(`${email}${DOMAIN}`)).cookie);
  ids.admin = (await u.a.get("/auth/me")).data.user.id;
  // 3 partners shop A (2 verified + online, 1 offline), 1 shop B
  const mk = async (n, shopId, { verify = true, online = true } = {}) => {
    const who = shopId === shopA.id ? u.a : u.b;
    const id = (await who.post("/delivery/partners", { name: `Partner ${n}`, email: `ap${n}${DOMAIN}`, phone: `98221000${n}0`, vehicleType: "bike" })).data.partner.id;
    if (verify) await who.patch(`/delivery/partners/${id}/verification`, { status: "VERIFIED" });
    if (online) await who.patch(`/delivery/partners/${id}/availability`, { availability: "AVAILABLE" });
    return id;
  };
  ids.p1 = await mk(1, shopA.id);
  ids.p2 = await mk(2, shopA.id);
  ids.p3 = await mk(3, shopA.id, { online: false });
  ids.pb = await mk(4, shopB.id);
  u.p1 = as((await login(`ap1${DOMAIN}`)).cookie);
  u.p2 = as((await login(`ap2${DOMAIN}`)).cookie);
});

after(async () => {
  srv?.stop();
  await cleanup();
  await sequelize.close();
});

test("pahunch: customer / partner board nahi; partner doosre ka assignment nahi", async () => {
  assert.equal((await api("/delivery/assignments/board")).status, 401);
  assert.equal((await u.c.get("/delivery/assignments/board")).status, 403);
  assert.equal((await u.p1.get("/delivery/assignments/board")).status, 403);
  assert.equal((await u.c.get("/delivery/assignments")).status, 403);
});

test("board + assign: khaali orders, niyam (shop, offline, pickup, PENDING order), PENDING record + suchna, duplicate nahi", async () => {
  ids.o1 = await newOrder();
  ids.pickup = await newOrder("pickup");
  ids.pending = await newOrder("delivery", false);
  let board = (await u.a.get("/delivery/assignments/board")).data.board;
  assert.deepEqual(board.unassigned.map((o) => o.id), [ids.o1]); // pickup / PENDING nahi
  assert.equal(board.counts.unassigned, 1);

  assert.equal((await assign(ids.pickup, ids.p1)).data.code, "ORDER_NOT_DELIVERY");
  assert.equal((await assign(ids.pending, ids.p1)).data.code, "ASSIGN_NOT_ALLOWED");
  assert.equal((await assign(ids.o1, ids.p3)).data.code, "PARTNER_OFFLINE");
  assert.equal((await assign(ids.o1, ids.pb)).data.code, "PARTNER_INVALID"); // doosri shop
  assert.equal((await assign(ids.o1, ids.p1, u.b)).status, 404);
  assert.deepEqual((await u.a.get(`/delivery/orders/${ids.o1}/partners`)).data.partners.map((p) => p.id).sort(), [ids.p1, ids.p2].sort());

  let res = await u.a.put(`/delivery/orders/${ids.o1}/partner`, { partnerId: ids.p1, note: "Subah 10 se pehle" });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const a1 = res.data.assignment;
  assert.deepEqual([a1.status, a1.partner.id, a1.assignedBy.id, a1.note], ["PENDING", ids.p1, ids.admin, "Subah 10 se pehle"]);
  assert.ok(a1.assignedAt);
  ids.a1 = a1.id;
  assert.equal((await assign(ids.o1, ids.p1)).data.code, "ALREADY_ASSIGNED");
  const n = await notes(ids.p1, "assignment.new");
  assert.equal(n.length, 1);
  assert.deepEqual([n[0].data.orderNumber !== undefined, n[0].link], [true, "/dashboard/deliveries"]);
  // Partner ko bell mein
  res = await u.p1.get("/notifications");
  assert.deepEqual([res.data.unread, res.data.notifications[0].type], [1, "assignment.new"]);
  board = (await u.a.get("/delivery/assignments/board")).data.board;
  assert.deepEqual([board.counts.unassigned, board.counts.pending, board.pending[0].id], [0, 1, ids.a1]);
});

test("ek saath 3 alag partners ko assign: sirf ek chalu assignment (lock + unique index)", async () => {
  ids.race = await newOrder();
  const results = await Promise.all([assign(ids.race, ids.p1), assign(ids.race, ids.p2), assign(ids.race, ids.p2)]);
  assert.ok(results.some((r) => r.status === 200));
  const active = await OrderAssignment.findAll({ where: { orderId: ids.race, status: ["PENDING", "ACCEPTED"] } });
  assert.equal(active.length, 1);
  assert.equal((await Order.findByPk(ids.race)).deliveryPartnerId, active[0].partnerId); // pointer = chalu assignment
  assert.equal((await u.a.del(`/delivery/orders/${ids.race}/partner`)).status, 200); // saaf
  assert.equal((await u.a.del(`/delivery/orders/${ids.race}/partner`)).data.code, "NOT_ASSIGNED");
});

test("partner: naye assignment dekhna, mana (wajah) -> order phir khaali + shop ko suchna; doosre ko dena", async () => {
  let mine = (await u.p1.get("/delivery/me/assignments")).data.assignments;
  assert.deepEqual(mine.map((a) => [a.id, a.status, a.order.id]), [[ids.a1, "PENDING", ids.o1]]);
  assert.equal((await u.p2.post(`/delivery/me/assignments/${ids.a1}/accept`)).status, 404); // doosre ka
  assert.equal((await u.p1.post(`/delivery/me/assignments/${ids.a1}/reject`, {})).data.errors.reason, "REASON_REQUIRED");
  let res = await u.p1.post(`/delivery/me/assignments/${ids.a1}/reject`, { reason: "Gaadi kharab hai" });
  assert.deepEqual([res.data.assignment.status, res.data.assignment.rejectReason], ["REJECTED", "Gaadi kharab hai"]);
  assert.equal((await u.p1.post(`/delivery/me/assignments/${ids.a1}/accept`)).data.code, "ASSIGNMENT_NOT_PENDING");
  assert.equal((await Order.findByPk(ids.o1)).deliveryPartnerId, null);
  const board = (await u.a.get("/delivery/assignments/board")).data.board;
  const back = board.unassigned.find((o) => o.id === ids.o1);
  assert.deepEqual([back.lastRejection.partner, back.lastRejection.reason], ["Partner 1", "Gaadi kharab hai"]);
  assert.equal((await notes(ids.admin, "assignment.rejected")).length, 1);

  res = await assign(ids.o1, ids.p2);
  ids.a2 = res.data.assignment.id;
  res = await u.p2.post(`/delivery/me/assignments/${ids.a2}/accept`);
  assert.equal(res.data.assignment.status, "ACCEPTED");
  assert.ok(res.data.assignment.respondedAt);
  assert.equal(await availability(ids.p2), "BUSY");
  assert.equal((await notes(ids.admin, "assignment.accepted")).length, 1);
});

test("reassign (maana hua bhi, maal nikalne se pehle): purana CANCELLED + suchna, availability free; nikalne ke baad nahi", async () => {
  let res = await assign(ids.o1, ids.p1);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  ids.a3 = res.data.assignment.id;
  const old = await OrderAssignment.findByPk(ids.a2);
  assert.deepEqual([old.status, old.cancelReason, old.cancelledBy], ["CANCELLED", "reassigned", ids.admin]);
  assert.equal(await availability(ids.p2), "AVAILABLE");
  assert.equal((await notes(ids.p2, "assignment.cancelled")).at(-1).data.reason, "reassigned");
  assert.equal((await u.p2.post(`/delivery/me/orders/${ids.o1}/status`, { status: "OUT_FOR_DELIVERY" })).data.code, "ASSIGNMENT_NOT_ACCEPTED");

  await u.p1.post(`/delivery/me/assignments/${ids.a3}/accept`);
  await u.a.post(`/orders/${ids.o1}/status`, { status: "READY" });
  res = await u.p1.post(`/delivery/me/orders/${ids.o1}/status`, { status: "OUT_FOR_DELIVERY" });
  assert.equal(res.data.order.status, "OUT_FOR_DELIVERY");
  assert.equal((await assign(ids.o1, ids.p2)).data.code, "ASSIGN_NOT_ALLOWED");
  assert.equal((await u.a.del(`/delivery/orders/${ids.o1}/partner`)).data.code, "ASSIGN_NOT_ALLOWED");
  const board = (await u.a.get("/delivery/assignments/board")).data.board;
  assert.equal(board.counts.outForDelivery, 1);
  await u.p1.post(`/delivery/me/orders/${ids.o1}/status`, { status: "DELIVERED" });
  const done = await OrderAssignment.findByPk(ids.a3);
  assert.equal(done.status, "COMPLETED");
  assert.ok(done.completedAt);
  assert.equal(await availability(ids.p1), "AVAILABLE");
});

test("capacity (DELIVERY_MAX_ACTIVE=2) + order cancel -> assignment CANCELLED + suchna + free", async () => {
  const o4 = await newOrder();
  const o5 = await newOrder();
  const o6 = await newOrder();
  await assign(o4, ids.p2);
  await assign(o5, ids.p2);
  const res = await assign(o6, ids.p2);
  assert.deepEqual([res.data.code, res.data.params], ["PARTNER_AT_CAPACITY", { max: 2 }]);
  assert.equal((await u.a.get(`/delivery/orders/${o6}/partners`)).data.partners.find((p) => p.id === ids.p2).atCapacity, true);

  const a4 = (await OrderAssignment.findOne({ where: { orderId: o4, status: "PENDING" } })).id;
  await u.p2.post(`/delivery/me/assignments/${a4}/accept`);
  assert.equal(await availability(ids.p2), "BUSY");
  await u.a.post(`/orders/${o4}/status`, { status: "CANCELLED", note: "Customer ne mana kiya" });
  const cancelled = await OrderAssignment.findByPk(a4);
  assert.deepEqual([cancelled.status, cancelled.cancelReason], ["CANCELLED", "order_cancelled"]);
  assert.equal((await notes(ids.p2, "assignment.cancelled")).at(-1).data.reason, "order_cancelled");
  assert.equal(await availability(ids.p2), "AVAILABLE");
  // Customer ka cancel (PENDING offer par bhi)
  const o7 = await newOrder();
  await assign(o7, ids.p1);
  await u.c.post(`/orders/${o7}/cancel`, { reason: "Galti se" });
  assert.equal((await OrderAssignment.findOne({ where: { orderId: o7 } })).status, "CANCELLED");
});

test("itihaas + suchnayein: order ka poora itihaas, filters, partner apna, padha karna; performance", async () => {
  let res = await u.a.get(`/delivery/assignments?orderId=${ids.o1}`);
  assert.deepEqual(res.data.assignments.map((a) => a.status), ["COMPLETED", "CANCELLED", "REJECTED"]); // naya pehle
  assert.equal((await u.a.get("/delivery/assignments?status=REJECTED")).data.pagination.total, 1);
  assert.equal((await u.a.get("/delivery/assignments?status=LOST")).data.errors.status, "STATUS_INVALID");
  assert.equal((await u.b.get(`/delivery/assignments?orderId=${ids.o1}`)).data.pagination.total, 0);
  const p1History = (await u.p1.get("/delivery/assignments")).data.assignments;
  assert.ok(p1History.every((a) => a.partner.id === ids.p1));
  assert.equal((await u.p2.get(`/delivery/assignments/${ids.a3}`)).status, 404); // p1 ka

  res = await u.p2.get("/notifications?unreadOnly=true");
  assert.ok(res.data.unread >= 3);
  const first = res.data.notifications[0];
  assert.ok((await u.p2.post(`/notifications/${first.id}/read`)).data.notification.readAt);
  assert.equal((await u.p1.post(`/notifications/${first.id}/read`)).status, 404); // doosre ki
  await u.p2.post("/notifications/read-all");
  assert.equal((await u.p2.get("/notifications/unread-count")).data.unread, 0);

  const perf = (await u.a.get(`/delivery/partners/${ids.p1}`)).data.partner.performance;
  assert.deepEqual([perf.rejected, perf.acceptanceRate], [1, 50]); // 1 maana (o1), 1 mana; o7 cancel bina jawab ke gina nahi
});
