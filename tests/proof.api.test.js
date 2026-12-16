// Delivery Proof & Confirmation (/api/delivery/me/assignments/:id/confirm, /orders/:orderId/proof*, /delivery-otp)
// - asli server + database + private storage. OTP (secure, encrypted, customer ko hi), galat / band / naya OTP,
// safal confirmation (photos, signature, receiver, note, GPS sahmati se), dohri (ek ke baad ek + ek saath),
// dekhna (shop poora, customer confirmation, baaki nahi), files ki pahunch.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { DOMAIN, cleanup, startServer, sequelize, Shop, Category, createUserWithRole } from "./helpers.js";
import { Product, ProductVariant } from "../src/modules/products/models/index.js";
import { StockItem } from "../src/modules/inventory/models/index.js";
import { OrderAssignment, DeliveryProof, DeliveryProofFile } from "../src/modules/delivery/models/index.js";
import { Order } from "../src/modules/orders/models/index.js";
import { Notification } from "../src/modules/notifications/index.js";
import { NotificationDelivery } from "../src/modules/notifications/models/index.js";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);

let srv;
let api;
let login;
let shopA;
let shopB;
let variantId;
const u = {};
const ids = {};
let seq = 0;
const rid = () => `test-prf-${Date.now()}-${++seq}`;
const as = (cookie) => ({
  cookie,
  get: (p) => api(p, { cookie }),
  post: (p, body) => api(p, { method: "POST", cookie, body }),
  put: (p, body) => api(p, { method: "PUT", cookie, body }),
});
/** Order -> p1 ko diya, maana, READY, uthaya (OTP bana); { orderId, assignmentId } */
const outForDelivery = async () => {
  await u.c.post("/cart/items", { variantId, quantity: 1 });
  const addr = { name: "Ramesh Patil", phone: "9822045190", address: "Gat 12", city: "Wagholi", state: "Maharashtra", pincode: "412207" };
  const res = await u.c.post("/orders", { requestId: rid(), fulfillment: "delivery", deliveryAddress: addr });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  const orderId = res.data.order.id;
  await u.a.post(`/orders/${orderId}/status`, { status: "CONFIRMED" });
  const asg = (await u.a.put(`/delivery/orders/${orderId}/partner`, { partnerId: ids.p1 })).data.assignment;
  await u.p1.post(`/delivery/me/assignments/${asg.id}/accept`);
  await u.a.post(`/orders/${orderId}/status`, { status: "READY" });
  const step = await u.p1.post(`/delivery/me/assignments/${asg.id}/status`, { status: "PICKED_UP" });
  assert.equal(step.status, 200, JSON.stringify(step.data));
  return { orderId, assignmentId: asg.id };
};
const otpOf = async (orderId) => (await u.c.get(`/delivery/orders/${orderId}/tracking`)).data.tracking.otp;
/** Multipart confirm, jaise screen bhejti hai */
const confirm = async (assignmentId, fields = {}, files = {}, who = u.p1) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) if (v !== undefined) form.append(k, String(v));
  for (const [field, list] of Object.entries(files)) for (const [i, buf] of list.entries()) form.append(field, new Blob([buf]), `${field}-${i}.png`);
  const res = await fetch(`${srv.base}/delivery/me/assignments/${assignmentId}/confirm`, { method: "POST", headers: { cookie: who.cookie }, body: form });
  return { status: res.status, data: await res.json().catch(() => ({})) };
};
const file = async (orderId, fileId, who) => {
  const res = await fetch(`${srv.base}/delivery/orders/${orderId}/proof/files/${fileId}`, { headers: { cookie: who.cookie } });
  return { status: res.status, type: res.headers.get("content-type"), cache: res.headers.get("cache-control"), body: Buffer.from(await res.arrayBuffer()) };
};
/** Delivery OTP ke bheje gaye sandesh (transaction ke baad jaate hain: thoda ruko) */
const otpMessages = async (count) => {
  for (let i = 0; i < 40; i += 1) {
    const rows = await NotificationDelivery.findAll({ where: { userId: ids.cust, event: "delivery.otp" }, order: [["id", "ASC"]] });
    if (rows.length >= count) return rows;
    await new Promise((r) => setTimeout(r, 100));
  }
  return NotificationDelivery.findAll({ where: { userId: ids.cust, event: "delivery.otp" } });
};
const wrongOf = (otp) => String((Number(otp) + 1) % 10 ** otp.length).padStart(otp.length, "0");

before(async () => {
  await cleanup();
  srv = await startServer(5076, { STORAGE_DRIVER: "local", NOTIFY_OTP_EMAIL_PROVIDER: "console", NOTIFY_CONSOLE_QUIET: "true" }); // delivery OTP: asli email nahi
  ({ api, login } = srv);
  shopA = await Shop.create({ name: "Test Shop Prf A", slug: "test-shop-prf-a" });
  shopB = await Shop.create({ name: "Test Shop Prf B", slug: "test-shop-prf-b" });
  const cat = await Category.create({ name: "Test Prf Cat", slug: "test-prf-cat" });
  const p = await Product.create({ name: "Test Prf Urea", slug: "test-prf-urea", categoryId: cat.id, unit: "kg", gstRate: 5, shopId: shopA.id });
  variantId = (await ProductVariant.create({ productId: p.id, shopId: shopA.id, packSize: 45, sku: "TESTPRF-45", sellingPrice: 300 })).id;
  await StockItem.create({ shopId: shopA.id, productId: p.id, variantId, quantity: 50 });
  await createUserWithRole(`pcust${DOMAIN}`, "CUSTOMER", shopA.id);
  await createUserWithRole(`pcust2${DOMAIN}`, "CUSTOMER", shopA.id);
  await createUserWithRole(`padmin${DOMAIN}`, "SHOP_ADMIN", shopA.id, { name: "Shop Admin Prf" });
  await createUserWithRole(`padminb${DOMAIN}`, "SHOP_ADMIN", shopB.id);
  for (const [k, email] of [["c", "pcust"], ["c2", "pcust2"], ["a", "padmin"], ["b", "padminb"]]) u[k] = as((await login(`${email}${DOMAIN}`)).cookie);
  ids.cust = (await u.c.get("/auth/me")).data.user.id;
  for (const n of [1, 2]) {
    const id = (await u.a.post("/delivery/partners", { name: `Prf Partner ${n}`, email: `pp${n}${DOMAIN}`, phone: `98224000${n}0`, vehicleType: "bike" })).data.partner.id;
    await api(`/delivery/partners/${id}/verification`, { method: "PATCH", cookie: u.a.cookie, body: { status: "VERIFIED" } });
    await api(`/delivery/partners/${id}/availability`, { method: "PATCH", cookie: u.a.cookie, body: { availability: "AVAILABLE" } });
    ids[`p${n}`] = id;
    u[`p${n}`] = as((await login(`pp${n}${DOMAIN}`)).cookie);
  }
});

after(async () => {
  srv?.stop();
  await cleanup();
  await sequelize.close();
});

test("OTP: uthate hi banta hai; sirf customer ko dikhta hai; DB / suchna mein plain nahi; bina proof 'pahuncha' band", async () => {
  ({ orderId: ids.o1, assignmentId: ids.a1 } = await outForDelivery());
  const otp = await otpOf(ids.o1);
  assert.match(otp.code, /^\d{4}$/);
  assert.equal(otp.locked, false);
  ids.otp1 = otp.code;
  assert.equal((await u.p1.get(`/delivery/orders/${ids.o1}/tracking`)).data.tracking.otp, null);
  assert.equal((await u.a.get(`/delivery/orders/${ids.o1}/tracking`)).data.tracking.otp, null);
  const row = await OrderAssignment.findByPk(ids.a1);
  assert.ok(row.otpCipher && !row.otpCipher.includes(otp.code) && row.otpCipher.split(".").length === 3);
  const notes = await Notification.findAll({ where: { userId: ids.cust } });
  assert.ok(notes.every((n) => !JSON.stringify(n.toJSON()).includes(`"${otp.code}"`)));

  let res = await u.p1.post(`/delivery/me/assignments/${ids.a1}/status`, { status: "DELIVERED" });
  assert.equal(res.data.code, "DELIVERY_CONFIRMATION_REQUIRED");
  res = await u.p1.post(`/delivery/me/orders/${ids.o1}/status`, { status: "DELIVERED" });
  assert.equal(res.data.code, "DELIVERY_CONFIRMATION_REQUIRED");
  assert.equal((await Order.findByPk(ids.o1)).status, "OUT_FOR_DELIVERY");
});

test("OTP customer tak: uthate hi SMS / email (itihaas mein code nahi); partner 'dobara bhejo' - wahi code, partner ko nahi, 30 sec", async () => {
  const [sent] = await otpMessages(1);
  assert.ok(sent, "delivery OTP was not sent to the customer");
  assert.deepEqual([sent.status, sent.sensitive, sent.body, sent.category], ["SENT", true, null, "delivery"]);
  assert.ok(!JSON.stringify(sent.toJSON()).includes(ids.otp1));
  assert.ok((await OrderAssignment.findByPk(ids.a1)).otpSentAt);

  let res = await u.p1.post(`/delivery/me/assignments/${ids.a1}/send-otp`);
  assert.equal(res.data.code, "DELIVERY_OTP_TOO_SOON");
  await OrderAssignment.update({ otpGeneratedAt: new Date(Date.now() - 60_000), otpSentAt: new Date(Date.now() - 60_000) }, { where: { id: ids.a1 } });
  assert.equal((await u.p2.post(`/delivery/me/assignments/${ids.a1}/send-otp`)).status, 404);
  assert.equal((await u.c.post(`/delivery/me/assignments/${ids.a1}/send-otp`)).status, 403);
  res = await u.p1.post(`/delivery/me/assignments/${ids.a1}/send-otp`);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.sent, true);
  assert.ok(["email", "sms", "whatsapp"].includes(res.data.via));
  assert.ok(!JSON.stringify(res.data).includes(ids.otp1)); // partner ko code kabhi nahi
  assert.equal((await otpMessages(2)).length, 2);
  assert.equal((await otpOf(ids.o1)).code, ids.otp1); // wahi OTP, naya nahi
  assert.equal((await u.p1.post(`/delivery/me/assignments/${ids.a1}/send-otp`)).data.code, "DELIVERY_OTP_TOO_SOON");
  await OrderAssignment.update({ otpGeneratedAt: new Date() }, { where: { id: ids.a1 } }); // agle test ka "30 sec" niyam
});

test("jaanch: OTP / receiver / rishta / phone / files (type, ginti); pahunch (customer, doosra partner)", async () => {
  const ok = { otp: ids.otp1, receiverName: "Ramesh Patil", receiverRelation: "SELF" };
  assert.equal((await confirm(ids.a1, { ...ok, otp: "" })).data.errors.otp, "OTP_REQUIRED");
  assert.equal((await confirm(ids.a1, { ...ok, otp: "12ab" })).data.errors.otp, "DELIVERY_OTP_FORMAT");
  assert.equal((await confirm(ids.a1, { ...ok, receiverName: "" })).data.errors.receiverName, "RECEIVER_REQUIRED");
  assert.equal((await confirm(ids.a1, { ...ok, receiverRelation: "BOSS" })).data.errors.receiverRelation, "RELATION_INVALID");
  assert.equal((await confirm(ids.a1, { ...ok, receiverPhone: "12" })).data.errors.receiverPhone, "PHONE_INVALID");
  assert.equal((await confirm(ids.a1, ok, { photos: [Buffer.from("not an image at all")] })).data.code, "FILE_TYPE_INVALID");
  assert.equal((await confirm(ids.a1, ok, { photos: [PNG, PNG, PNG, PNG] })).data.code, "FILE_TOO_MANY");
  assert.equal((await confirm(ids.a1, ok, {}, u.c)).status, 403);
  assert.equal((await confirm(ids.a1, ok, {}, u.p2)).status, 404);
  assert.equal(await DeliveryProof.count({ where: { orderId: ids.o1 } }), 0);
  assert.equal((await OrderAssignment.findByPk(ids.a1)).otpAttempts, 0); // jaanch fail par ginti nahi
});

test("galat OTP: ginti, 5 baad band (sahi bhi nahi); naya OTP: customer (code) / shop (code nahi), 30 sec, doosre nahi", async () => {
  const wrong = wrongOf(ids.otp1);
  let res = await confirm(ids.a1, { otp: wrong, receiverName: "Ramesh", receiverRelation: "SELF" });
  assert.deepEqual([res.status, res.data.code, res.data.errors.otp], [400, "DELIVERY_OTP_WRONG", "DELIVERY_OTP_WRONG"]);
  assert.equal((await OrderAssignment.findByPk(ids.a1)).otpAttempts, 1);
  for (let i = 0; i < 4; i += 1) await confirm(ids.a1, { otp: wrong, receiverName: "Ramesh", receiverRelation: "SELF" });
  res = await confirm(ids.a1, { otp: ids.otp1, receiverName: "Ramesh", receiverRelation: "SELF" });
  assert.deepEqual([res.status, res.data.code], [429, "DELIVERY_OTP_LOCKED"]);
  assert.equal((await otpOf(ids.o1)).locked, true);
  assert.equal((await Order.findByPk(ids.o1)).status, "OUT_FOR_DELIVERY");
  assert.equal((await u.p1.post(`/delivery/me/assignments/${ids.a1}/send-otp`)).data.code, "DELIVERY_OTP_LOCKED"); // band OTP partner nahi khol sakta

  assert.equal((await u.c.post(`/delivery/orders/${ids.o1}/delivery-otp`)).data.code, "DELIVERY_OTP_TOO_SOON");
  await OrderAssignment.update({ otpGeneratedAt: new Date(Date.now() - 60_000) }, { where: { id: ids.a1 } });
  assert.equal((await u.c2.post(`/delivery/orders/${ids.o1}/delivery-otp`)).status, 404);
  assert.equal((await u.b.post(`/delivery/orders/${ids.o1}/delivery-otp`)).status, 404);
  assert.equal((await u.p1.post(`/delivery/orders/${ids.o1}/delivery-otp`)).status, 404); // partner khud nahi
  res = await u.a.post(`/delivery/orders/${ids.o1}/delivery-otp`);
  assert.deepEqual(res.data, { success: true, regenerated: true }); // shop ko code nahi
  await OrderAssignment.update({ otpGeneratedAt: new Date(Date.now() - 60_000) }, { where: { id: ids.a1 } });
  res = await u.c.post(`/delivery/orders/${ids.o1}/delivery-otp`);
  assert.match(res.data.otp, /^\d{4}$/);
  ids.otp1 = res.data.otp;
  const otp = await otpOf(ids.o1);
  assert.deepEqual([otp.code, otp.locked], [ids.otp1, false]);
  assert.equal((await OrderAssignment.findByPk(ids.a1)).otpAttempts, 0);
});

test("safal: OTP + receiver + 2 photo + signature + note + GPS (sahmati) -> DELIVERED, COMPLETED, OTP mita, files private", async () => {
  const stockBefore = await StockItem.findOne({ where: { shopId: shopA.id, variantId } });
  const res = await confirm(
    ids.a1,
    { otp: ids.otp1, receiverName: "Sunita Patil", receiverRelation: "FAMILY", receiverPhone: "9822011122", note: "Gate ke paas diya", locationConsent: "true", lat: "18.5912", lng: "73.9881", accuracy: "15", deviceTime: new Date().toISOString() },
    { photos: [PNG, JPG], signature: [PNG] }
  );
  assert.equal(res.status, 201, JSON.stringify(res.data));
  const p = res.data.proof;
  assert.deepEqual([p.otpVerified, p.receiver.name, p.receiver.relation, p.receiver.phone, p.note, p.viewer], [true, "Sunita Patil", "FAMILY", "+919822011122", "Gate ke paas diya", "partner"]);
  assert.deepEqual(p.location && [p.location.lat, p.location.lng], [18.5912, 73.9881]);
  assert.deepEqual(p.files.map((f) => [f.kind, f.ext]), [["photo", "png"], ["photo", "jpg"], ["signature", "png"]]);
  assert.ok(p.deliveredAt && p.deviceTime);
  assert.ok(!JSON.stringify(p).includes("http")); // koi public URL nahi
  ids.proofFiles = p.files;

  const order = await Order.findByPk(ids.o1);
  assert.deepEqual([order.status, order.stockDeducted], ["DELIVERED", true]);
  const a = await OrderAssignment.findByPk(ids.a1);
  assert.deepEqual([a.status, a.deliveryStatus, a.otpCipher], ["COMPLETED", "DELIVERED", null]);
  const stockAfter = await StockItem.findOne({ where: { shopId: shopA.id, variantId } });
  assert.equal(Number(stockAfter.quantity), Number(stockBefore.quantity)); // stock uthane par hi bika tha, dobara nahi
  // Files private-uploads mein, /uploads mein nahi; storage key ka koi URL nahi
  const rows = await DeliveryProofFile.findAll({ where: { proofId: p.id } });
  assert.ok(rows.every((r) => r.fileKey.startsWith("plocal:delivery-proofs/")));
  assert.ok(rows.every((r) => existsSync(path.resolve("private-uploads", r.fileKey.slice("plocal:".length)))));
  assert.equal((await fetch(`${srv.base.replace("/api", "")}/uploads/${rows[0].fileKey.slice("plocal:".length)}`)).status, 404);
  // Customer ko suchna + itihaas mein receiver
  const n = await Notification.findOne({ where: { userId: ids.cust, type: "delivery.status" }, order: [["id", "DESC"]] });
  assert.equal(n.data.status, "DELIVERED");
  const tr = (await u.c.get(`/delivery/orders/${ids.o1}/tracking`)).data.tracking;
  assert.deepEqual([tr.otp, tr.proofAvailable], [null, true]);
  assert.match(tr.timeline.at(-1).note, /Received by Sunita Patil \(family\)/);
});

test("dohri confirmation: dobara -> 409 (sahi OTP par bhi); ek saath do -> sirf ek, stock / proof ek baar", async () => {
  let res = await confirm(ids.a1, { otp: ids.otp1, receiverName: "Sunita", receiverRelation: "FAMILY" });
  assert.deepEqual([res.status, res.data.code], [409, "DELIVERY_ALREADY_CONFIRMED"]);

  const { orderId, assignmentId } = await outForDelivery();
  const otp = (await otpOf(orderId)).code;
  const body = { otp, receiverName: "Ramesh Patil", receiverRelation: "SELF" };
  const results = await Promise.all([confirm(assignmentId, body, { photos: [PNG] }), confirm(assignmentId, body, { photos: [PNG] }), confirm(assignmentId, body)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409, 409]);
  assert.ok(results.filter((r) => r.status === 409).every((r) => r.data.code === "DELIVERY_ALREADY_CONFIRMED"));
  assert.equal(await DeliveryProof.count({ where: { orderId } }), 1);
  // Haari hui request ki file storage mein nahi rehti
  const proof = await DeliveryProof.findOne({ where: { orderId }, include: ["files"] });
  assert.ok(proof.files.length <= 1);
  assert.equal((await Order.findByPk(orderId)).status, "DELIVERED");
  ids.o2 = orderId;
});

test("dekhna: shop poora (GPS, phone); customer confirmation (GPS / phone nahi); doosre nahi; files sahi logon ko", async () => {
  let res = await u.a.get(`/delivery/orders/${ids.o1}/proof`);
  assert.equal(res.status, 200);
  assert.deepEqual([res.data.proof.viewer, res.data.proof.receiver.phone, res.data.proof.location.lat, res.data.proof.partner.name], ["shop", "+919822011122", 18.5912, "Prf Partner 1"]);
  res = await u.c.get(`/delivery/orders/${ids.o1}/proof`);
  assert.deepEqual([res.data.proof.viewer, res.data.proof.receiver.phone, res.data.proof.location, res.data.proof.deviceTime, res.data.proof.otpVerified], ["customer", null, undefined, undefined, true]);
  assert.equal(res.data.proof.files.length, 3);
  assert.equal((await u.c2.get(`/delivery/orders/${ids.o1}/proof`)).status, 404);
  assert.equal((await u.b.get(`/delivery/orders/${ids.o1}/proof`)).status, 404);
  assert.equal((await u.p2.get(`/delivery/orders/${ids.o1}/proof`)).status, 404);
  assert.equal((await api(`/delivery/orders/${ids.o1}/proof`)).status, 401);

  const photo = ids.proofFiles[0];
  let f = await file(ids.o1, photo.id, u.a);
  assert.deepEqual([f.status, f.type, f.cache], [200, "image/png", "private, no-store"]);
  assert.ok(f.body.equals(PNG));
  assert.equal((await file(ids.o1, ids.proofFiles[1].id, u.c)).type, "image/jpeg");
  assert.equal((await file(ids.o1, photo.id, u.c2)).status, 404);
  assert.equal((await file(ids.o1, photo.id, u.b)).status, 404);
  f = await file(ids.o2, photo.id, u.a); // doosre order ki file id
  assert.equal(f.status, 404);

  // Proof nahi (shop ne seedha pahunchaya)
  const { orderId } = await outForDelivery();
  await u.a.post(`/orders/${orderId}/status`, { status: "DELIVERED" });
  assert.equal((await u.a.get(`/delivery/orders/${orderId}/proof`)).data.code, "DELIVERY_PROOF_NOT_FOUND");
  assert.equal((await u.a.get(`/delivery/orders/${orderId}/tracking`)).data.tracking.proofAvailable, false);
});

test("bina sahmati GPS nahi rakhte; photo zaroori nahi (default); fail ke baad confirm nahi", async () => {
  const { orderId, assignmentId } = await outForDelivery();
  const otp = (await otpOf(orderId)).code;
  const res = await confirm(assignmentId, { otp, receiverName: "Ramesh", receiverRelation: "SELF", lat: "18.5", lng: "73.9" });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  assert.equal((await u.a.get(`/delivery/orders/${orderId}/proof`)).data.proof.location, null);
  assert.equal(res.data.proof.files.length, 0); // photo zaroori nahi (default)

  // Fail ke baad
  const f = await outForDelivery();
  const failOtp = (await otpOf(f.orderId)).code;
  await u.p1.post(`/delivery/me/assignments/${f.assignmentId}/status`, { status: "FAILED", reason: "CUSTOMER_UNAVAILABLE" });
  assert.equal((await OrderAssignment.findByPk(f.assignmentId)).otpCipher, null);
  assert.equal((await confirm(f.assignmentId, { otp: failOtp, receiverName: "Ramesh", receiverRelation: "SELF" })).data.code, "ASSIGNMENT_NOT_ACCEPTED");
  assert.equal((await otpOf(f.orderId)), null);
});
