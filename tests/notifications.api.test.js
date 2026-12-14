// Notification Management (/api/notifications) - asli server + asli database.
// Bhejna (template, bhasha, pasand), dohraav nahi, rollback = kuch nahi, outbox + retry (nakli provider),
// itihaas + read / unread, pasand (zaroori shreni), templates (admin), OTP (itihaas mein OTP nahi),
// orders / payments / khata se suchna, Twilio report, pahunch (authorization).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Op } from "sequelize";
import { DOMAIN, cleanup, startServer, sequelize, Shop, Category, User, createUserWithRole } from "./helpers.js";
import { Product, ProductVariant } from "../src/modules/products/models/index.js";
import { StockItem } from "../src/modules/inventory/models/index.js";
import { Notification, NotificationDelivery, NotificationTemplate, sendNotification, runRetrySweep, registerProvider } from "../src/modules/notifications/index.js";
import { clearTemplateCache } from "../src/modules/notifications/services/template.service.js";
import { twilioSignature } from "../src/modules/notifications/providers/twilio.provider.js";

const PORT = 5075;
const ENV = {
  PAYMENT_GATEWAY: "mock",
  NOTIFY_EMAIL_PROVIDER: "console",
  NOTIFY_SMS_PROVIDER: "console",
  NOTIFY_WHATSAPP_PROVIDER: "console",
  NOTIFY_OTP_EMAIL_PROVIDER: "console", // test mein asli email nahi
  NOTIFY_CONSOLE_QUIET: "true",
  NOTIFY_RETRY: "off", // server ka sweep test ki rows na uthaye
  REMINDER_AUTO: "off",
  TWILIO_AUTH_TOKEN: "test_twilio_token",
  PUBLIC_URL: `http://localhost:${PORT}`,
};

// Is test process mein nakli provider (fail / pass hum chunte hain)
const fake = { mode: "ok", sent: [] };
const fakeProvider = {
  isAvailable: () => true,
  send: async (msg) => {
    if (fake.mode === "fail") throw new Error("Gateway timeout");
    if (fake.mode === "permanent") throw Object.assign(new Error("Invalid number"), { permanent: true });
    fake.sent.push(msg);
    return { status: "SENT", providerMessageId: `fake-${fake.sent.length}` };
  },
};
registerProvider("SMS", "fake", fakeProvider);
registerProvider("EMAIL", "fake", fakeProvider);
registerProvider("WHATSAPP", "fake", fakeProvider);
Object.assign(process.env, { NOTIFY_SMS_PROVIDER: "fake", NOTIFY_EMAIL_PROVIDER: "fake", NOTIFY_WHATSAPP_PROVIDER: "fake", NOTIFY_MAX_ATTEMPTS: "3" });

let srv;
let api;
let shop;
let shopB;
let variantId;
const u = {};
const ids = {};
let seq = 0;
const rid = () => `test-notif-${Date.now()}-${++seq}`;
const as = (cookie) => ({
  get: (path) => api(path, { cookie }),
  post: (path, body) => api(path, { method: "POST", cookie, body }),
  put: (path, body) => api(path, { method: "PUT", cookie, body }),
  patch: (path, body) => api(path, { method: "PATCH", cookie, body }),
});
const waitFor = async (fn, ms = 4000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error("waitFor: time out");
    await new Promise((r) => setTimeout(r, 50));
  }
};
const TOUCHED_TEMPLATES = ["order.status.CONFIRMED", "auth.otp", "payment.received"];
const cleanTemplates = async () => {
  await NotificationTemplate.destroy({ where: { key: TOUCHED_TEMPLATES } });
  clearTemplateCache();
};

before(async () => {
  await cleanup();
  await cleanTemplates();
  srv = await startServer(PORT, ENV);
  api = srv.api;
  shop = await Shop.create({ name: "Test Shop Notify", slug: "test-shop-notify", city: "Nashik", state: "Maharashtra" });
  shopB = await Shop.create({ name: "Test Shop Notify B", slug: "test-shop-notify-b" });
  const cat = await Category.create({ name: "Test Notify Cat", slug: "test-notify-cat" });
  const p = await Product.create({ name: "Test Notify DAP", slug: "test-notify-dap", categoryId: cat.id, unit: "kg", gstRate: 5, shopId: shop.id });
  variantId = (await ProductVariant.create({ productId: p.id, shopId: shop.id, packSize: 50, sku: "TESTNOTIFY-50", sellingPrice: 1350 })).id;
  await StockItem.create({ shopId: shop.id, productId: p.id, variantId, quantity: 100 });
  await createUserWithRole(`ncust${DOMAIN}`, "CUSTOMER", shop.id, { name: "Ramesh Patil", phone: "+919800000101", language: "hi" });
  await createUserWithRole(`ncust2${DOMAIN}`, "CUSTOMER", shop.id, { name: "Suresh", phone: "+919800000102", language: "en" });
  await createUserWithRole(`nadmin${DOMAIN}`, "SHOP_ADMIN", shop.id, { name: "Shop Admin" });
  await createUserWithRole(`nadminb${DOMAIN}`, "SHOP_ADMIN", shopB.id, { name: "Shop B Admin" });
  await createUserWithRole(`nsuper${DOMAIN}`, "SUPER_ADMIN", null, { name: "Super" });
  ids.otpUser = (await createUserWithRole(`notp${DOMAIN}`, "CUSTOMER", shop.id, { name: "OTP User" })).id; // login nahi (cooldown nahi)
  for (const [k, email] of [["c", "ncust"], ["c2", "ncust2"], ["a", "nadmin"], ["b", "nadminb"], ["s", "nsuper"]]) {
    const { cookie, user } = await srv.login(`${email}${DOMAIN}`);
    u[k] = as(cookie);
    ids[k] = user.id;
  }
});

after(async () => {
  srv?.stop();
  await cleanTemplates();
  await cleanup();
  await sequelize.close();
});

const confirmedFor = (userId, extra = {}, options = {}) =>
  sendNotification({ event: "order.status", variant: "CONFIRMED", userId, shopId: shop.id, data: { orderId: 1, orderNumber: `AQ-T${++seq}`, shopName: shop.name }, link: "/dashboard/orders/details?id=1", ...extra }, options);

test("bhejna: template user ki bhasha mein + dono bhashaon ka text, raaste template se; dohraav nahi", async () => {
  fake.mode = "ok";
  const key = `test:notify:${Date.now()}`;
  const n = await confirmedFor(ids.c, { dedupeKey: key });
  assert.equal(n.type, "order.status");
  assert.equal(n.category, "orders");
  assert.equal(n.inApp, true);
  assert.match(n.title, /की पुष्टि हुई/); // customer ki bhasha hindi
  assert.match(n.content.en.title, /confirmed/);
  assert.equal(n.data.status, "CONFIRMED");
  // order.status.CONFIRMED default: IN_APP + EMAIL + SMS
  const rows = await waitFor(async () => {
    const r = await NotificationDelivery.findAll({ where: { notificationId: n.id }, order: [["channel", "ASC"]] });
    return r.length === 2 && r.every((x) => x.status === "SENT") && r;
  });
  assert.deepEqual(rows.map((r) => [r.channel, r.recipient, r.provider, r.attempts]), [
    ["EMAIL", `ncust${DOMAIN}`, "fake", 1],
    ["SMS", "+919800000101", "fake", 1],
  ]);
  // Wahi dedupeKey dobara -> kuch nahi (na suchna, na sandesh)
  assert.equal(await confirmedFor(ids.c, { dedupeKey: key }), null);
  assert.equal(await Notification.count({ where: { dedupeKey: key } }), 1);
  assert.equal(await NotificationDelivery.count({ where: { dedupeKey: { [Op.like]: `${key}:%` } } }), 2);
});

test("transaction ke andar: rollback -> na suchna na sandesh; takraav (duplicate) se bahar ki transaction nahi tootti", async () => {
  const key = `test:notify:tx:${Date.now()}`;
  await assert.rejects(
    sequelize.transaction(async (transaction) => {
      await confirmedFor(ids.c, { dedupeKey: key }, { transaction });
      await sendNotification({ event: "order.status", variant: "CONFIRMED", userId: ids.c, data: { orderNumber: "AQ-TX" }, dedupeKey: key }, { transaction });
      throw new Error("rollback");
    }),
    /rollback/
  );
  assert.equal(await Notification.count({ where: { dedupeKey: key } }), 0);
  // Ek transaction mein do baar wahi key: doosri null, pehli bachi (savepoint)
  await sequelize.transaction(async (transaction) => {
    const first = await sendNotification({ event: "order.status", variant: "CONFIRMED", userId: ids.c, data: { orderNumber: "AQ-TX" }, dedupeKey: key }, { transaction });
    const second = await sendNotification({ event: "order.status", variant: "CONFIRMED", userId: ids.c, data: { orderNumber: "AQ-TX" }, dedupeKey: key }, { transaction });
    assert.ok(first);
    assert.equal(second, null);
  });
  assert.equal(await Notification.count({ where: { dedupeKey: key } }), 1);
});

test("retry: fail -> QUEUED + agla samay; sweep par dobara; maxAttempts ke baad FAILED; pakki galti turant FAILED", async () => {
  fake.mode = "fail";
  const n = await confirmedFor(ids.c2, { channels: ["SMS"], dedupeKey: `test:notify:retry:${Date.now()}` });
  let row = await waitFor(async () => {
    const r = await NotificationDelivery.findOne({ where: { notificationId: n.id } });
    return r?.attempts === 1 && r.status === "QUEUED" && r;
  });
  assert.equal(row.lastError, "Gateway timeout");
  assert.ok(row.nextAttemptAt > new Date(Date.now() + 30_000)); // ~1 minute baad
  // Abhi samay nahi -> sweep nahi uthata
  await runRetrySweep();
  await row.reload();
  assert.equal(row.attempts, 1);
  // 2 minute baad: dusri koshish bhi fail -> QUEUED; phir teesri (max 3) -> FAILED
  await runRetrySweep({ now: new Date(Date.now() + 2 * 60_000) });
  await row.reload();
  assert.deepEqual([row.status, row.attempts], ["QUEUED", 2]);
  await runRetrySweep({ now: new Date(Date.now() + 60 * 60_000) });
  await row.reload();
  assert.deepEqual([row.status, row.attempts], ["FAILED", 3]);
  assert.equal(row.nextAttemptAt, null);
  ids.failed = row.id;

  // Pakki galti (galat number): dobara koshish nahi
  fake.mode = "permanent";
  const n2 = await confirmedFor(ids.c2, { channels: ["SMS"], dedupeKey: `test:notify:perm:${Date.now()}` });
  row = await waitFor(async () => {
    const r = await NotificationDelivery.findOne({ where: { notificationId: n2.id } });
    return r?.status === "FAILED" && r;
  });
  assert.deepEqual([row.attempts, row.lastError], [1, "Invalid number"]);

  // Recovery: provider theek -> sweep bhejta hai
  fake.mode = "ok";
  const n3 = await sendNotification({ event: "payment.received", userId: ids.c2, shopId: shop.id, data: { orderNumber: "AQ-R", amount: 500, number: "PAY-1", method: "UPI", shopName: shop.name }, channels: ["SMS"] });
  await waitFor(async () => (await NotificationDelivery.findOne({ where: { notificationId: n3.id } }))?.status === "SENT");
  assert.match(fake.sent.at(-1).message, /₹500/);
  assert.match(fake.sent.at(-1).message, /UPI/);
});

test("outbox API: customer 403; shop admin sirf apni shop ka; FAILED dobara bhejna (ek hi baar); OTP / SENT dobara nahi", async () => {
  assert.equal((await u.c.get("/notifications/deliveries")).status, 403);
  let res = await u.b.get("/notifications/deliveries");
  assert.equal(res.status, 200);
  assert.ok(res.data.deliveries.every((d) => d.shopId === shopB.id));
  assert.equal((await u.b.post(`/notifications/deliveries/${ids.failed}/retry`)).status, 404); // doosri shop ka
  res = await u.a.get("/notifications/deliveries?status=FAILED&channel=sms");
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.ok(res.data.deliveries.some((d) => d.id === ids.failed && d.retryable));
  assert.ok(res.data.summary.FAILED >= 2);
  assert.equal((await u.a.get("/notifications/deliveries?status=NOPE")).data.errors.status, "STATUS_INVALID");
  // Dobara: server ka provider (console) -> SENT
  res = await u.a.post(`/notifications/deliveries/${ids.failed}/retry`);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.deepEqual([res.data.delivery.status, res.data.delivery.attempts, res.data.delivery.retryable], ["SENT", 4, false]);
  res = await u.a.post(`/notifications/deliveries/${ids.failed}/retry`);
  assert.deepEqual([res.status, res.data.code], [409, "NOTIFICATION_NOT_RETRYABLE"]);
  // Super admin: sab, shop filter
  res = await u.s.get(`/notifications/deliveries?shopId=${shop.id}&limit=100`);
  assert.ok(res.data.deliveries.length >= 3 && res.data.deliveries.every((d) => d.shopId === shop.id));
});

test("itihaas: list, filters, read / unread, sab padha; doosre ki suchna 404", async () => {
  const mine = await waitFor(async () => {
    const r = await u.c.get("/notifications?limit=50");
    return r.data.notifications.length >= 2 && r;
  });
  assert.equal(mine.status, 200);
  const first = mine.data.notifications[0];
  assert.ok(first.content.hi.title && first.content.en.title);
  assert.equal(mine.data.unread, (await u.c.get("/notifications/unread-count")).data.unread);
  let res = await u.c.post(`/notifications/${first.id}/read`);
  assert.ok(res.data.notification.readAt);
  res = await u.c.get("/notifications?status=read");
  assert.ok(res.data.notifications.some((n) => n.id === first.id));
  res = await u.c.get("/notifications?status=unread");
  assert.ok(!res.data.notifications.some((n) => n.id === first.id));
  res = await u.c.post(`/notifications/${first.id}/unread`);
  assert.equal(res.data.notification.readAt, null);
  assert.equal((await u.c.get("/notifications?category=payments")).data.notifications.length, 0); // customer 1 ko payment suchna nahi
  assert.equal((await u.c.get("/notifications?category=nope")).data.errors.category, "CATEGORY_INVALID");
  assert.equal((await u.c2.post(`/notifications/${first.id}/read`)).status, 404); // doosre ki
  res = await u.c.post("/notifications/read-all", { category: "orders" });
  assert.ok(res.data.updated >= 1);
  assert.equal((await u.c.get("/notifications/unread-count")).data.unread, 0);
  assert.equal((await api("/notifications")).status, 401);
});

test("pasand: default sab chalu, security zaroori; band raasta = na sandesh, app band = bell mein nahi", async () => {
  let res = await u.c2.get("/notifications/preferences");
  assert.equal(res.status, 200);
  const security = res.data.preferences.categories.find((c) => c.key === "security");
  assert.equal(security.mandatory, true);
  assert.deepEqual(res.data.preferences.categories.map((c) => c.key), ["security", "orders", "payments", "khata", "delivery", "general"]);
  assert.ok(res.data.preferences.categories.every((c) => Object.values(c.channels).every(Boolean)));
  assert.equal(res.data.preferences.contact.phone, "+919800000102");
  // Shop admin ko khata (customer) shreni nahi
  assert.ok(!(await u.a.get("/notifications/preferences")).data.preferences.categories.some((c) => c.key === "khata"));

  res = await u.c2.put("/notifications/preferences", { categories: { security: { EMAIL: false } } });
  assert.deepEqual([res.status, res.data.errors["categories.security.EMAIL"]], [400, "PREFERENCE_MANDATORY"]);
  res = await u.c2.put("/notifications/preferences", { categories: { orders: { FAX: true } } });
  assert.equal(res.data.errors["categories.orders.FAX"], "CHANNEL_INVALID");
  res = await u.c2.put("/notifications/preferences", { categories: { orders: { SMS: "no" } } });
  assert.equal(res.data.errors["categories.orders.SMS"], "PREFERENCES_INVALID");
  assert.equal((await u.c2.put("/notifications/preferences", { language: "fr" })).data.errors.language, "LANGUAGE_INVALID");
  assert.equal((await u.c2.put("/notifications/preferences", {})).status, 400);

  res = await u.c2.put("/notifications/preferences", { categories: { orders: { SMS: false, IN_APP: false } }, language: "hi" });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const orders = res.data.preferences.categories.find((c) => c.key === "orders");
  assert.deepEqual(orders.channels, { IN_APP: false, EMAIL: true, SMS: false, WHATSAPP: true });
  assert.equal(res.data.preferences.language, "hi");

  fake.mode = "ok";
  const n = await confirmedFor(ids.c2);
  assert.equal(n.inApp, false);
  assert.match(n.title, /पुष्टि/); // nayi bhasha
  await waitFor(async () => (await NotificationDelivery.findAll({ where: { notificationId: n.id } })).some((d) => d.status === "SENT"));
  assert.deepEqual((await NotificationDelivery.findAll({ where: { notificationId: n.id } })).map((d) => d.channel), ["EMAIL"]);
  assert.ok(!(await u.c2.get("/notifications?limit=50")).data.notifications.some((x) => x.id === n.id)); // bell mein nahi
  // Doosri shreni par asar nahi
  const p = await sendNotification({ event: "payment.received", userId: ids.c2, data: { amount: 10, orderNumber: "X", number: "P", method: "CASH", shopName: "S" } });
  assert.equal(p.inApp, true);
  await u.c2.put("/notifications/preferences", { categories: { orders: { SMS: true, IN_APP: true } }, language: "en" });
});

test("templates: sirf super admin; anjaana variable / OTP bina {code} galat; badla text + raasta band; reset", async () => {
  assert.equal((await u.c.get("/notifications/templates")).status, 403);
  assert.equal((await u.a.get("/notifications/templates")).status, 403); // shop admin: platform ka kaam
  let res = await u.s.get("/notifications/templates");
  assert.equal(res.status, 200);
  const confirmed = res.data.templates.find((t) => t.key === "order.status.CONFIRMED");
  assert.equal(confirmed.category, "orders");
  assert.ok(confirmed.variables.includes("orderNumber"));
  assert.deepEqual(confirmed.channels.filter((c) => c.active).map((c) => c.channel), ["IN_APP", "EMAIL", "SMS"]);
  assert.ok(!res.data.templates.find((t) => t.key === "auth.otp").channels.some((c) => c.channel === "IN_APP"));

  const base = { key: "order.status.CONFIRMED", channel: "SMS", locale: "en" };
  res = await u.s.put("/notifications/templates", { ...base, title: "Hi", body: "Order {orderNo} ok" });
  assert.deepEqual([res.status, res.data.errors.body], [400, "TEMPLATE_VARIABLE_UNKNOWN"]);
  assert.equal(res.data.params.name, "orderNo");
  res = await u.s.put("/notifications/templates", { key: "auth.otp", channel: "EMAIL", locale: "en", title: "Login", body: "Your code" });
  assert.equal(res.data.errors.body, "TEMPLATE_CODE_REQUIRED");
  res = await u.s.put("/notifications/templates", { ...base, key: "nope.key", title: "x", body: "y" });
  assert.equal(res.status, 404);
  res = await u.s.post("/notifications/templates/preview", { ...base, title: "Order {orderNumber}", body: "{shopName}: order {orderNumber} pakka." });
  assert.deepEqual(res.data.preview, { title: "Order AQ-1024", body: "Kisan Kendra: order AQ-1024 pakka." });

  res = await u.s.put("/notifications/templates", { ...base, title: "Order {orderNumber}", body: "{shopName}: order {orderNumber} pakka." });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.ok(res.data.template.channels.find((c) => c.channel === "SMS").custom);
  clearTemplateCache();
  fake.mode = "ok";
  const n = await confirmedFor(ids.c2, { channels: ["SMS"] });
  await waitFor(async () => (await NotificationDelivery.findOne({ where: { notificationId: n.id } }))?.status === "SENT");
  assert.equal(fake.sent.at(-1).message, `Test Shop Notify: order ${n.data.orderNumber} pakka.`);

  // Raasta band (dono bhasha) -> SMS nahi jaata; OTP ka raasta band nahi hota
  res = await u.s.patch("/notifications/templates/active", { key: "order.status.CONFIRMED", channel: "SMS", active: false });
  assert.equal(res.data.template.channels.find((c) => c.channel === "SMS").active, false);
  assert.equal(await NotificationTemplate.count({ where: { key: "order.status.CONFIRMED", channel: "SMS", active: false } }), 2);
  assert.equal((await NotificationTemplate.findOne({ where: { key: "order.status.CONFIRMED", channel: "SMS", locale: "en" } })).body, "{shopName}: order {orderNumber} pakka."); // text bacha
  res = await u.s.patch("/notifications/templates/active", { key: "auth.otp", channel: "EMAIL", active: false });
  assert.deepEqual([res.status, res.data.errors?.active], [400, "TEMPLATE_MANDATORY"]);
  clearTemplateCache();
  const n2 = await confirmedFor(ids.c2, { channels: ["SMS"] });
  assert.equal(await NotificationDelivery.count({ where: { notificationId: n2.id } }), 0);

  res = await u.s.post("/notifications/templates/reset", { key: "order.status.CONFIRMED", channel: "SMS" });
  assert.equal(res.status, 200);
  const sms = res.data.template.channels.find((c) => c.channel === "SMS");
  assert.deepEqual([sms.active, sms.custom], [true, false]);
});

test("OTP: notifications se jaata hai; itihaas mein OTP / sandesh / poora email nahi", async () => {
  const email = `notp${DOMAIN}`;
  const res = await api("/auth/otp/request", { method: "POST", body: { identifier: email } });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(JSON.stringify(res.data).match(/\b\d{6}\b/), null); // jawab mein OTP nahi
  const row = await NotificationDelivery.findOne({ where: { event: "auth.otp", userId: ids.otpUser }, order: [["id", "DESC"]] });
  assert.deepEqual([row.status, row.sensitive, row.body, row.channel, row.category], ["SENT", true, null, "EMAIL", "security"]);
  assert.equal(row.recipient, `no***${DOMAIN}`);
  assert.match(row.subject, /^\*{6} is your AgriQuick login OTP$/);
  // Admin ki list mein bhi text nahi, dobara bhejna nahi
  const list = await u.s.get("/notifications/deliveries?event=auth.otp&limit=5");
  const item = list.data.deliveries.find((d) => d.id === row.id);
  assert.deepEqual([item.body, item.retryable], [null, false]);
  await NotificationDelivery.destroy({ where: { id: row.id } });
});

test("orders + payments: naya order -> shop admin; confirm -> customer; payment / refund -> customer; customer cancel -> shop", async () => {
  const c = u.c;
  await c.post("/cart/items", { variantId, quantity: 2 });
  let res = await c.post("/orders", { requestId: rid(), fulfillment: "pickup", billingAddress: { name: "Ramesh Patil", phone: "9800000101", address: "Gangapur", city: "Nashik", state: "Maharashtra", pincode: "422013" } });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  const order = res.data.order;
  const placed = await Notification.findOne({ where: { userId: ids.a, type: "order.placed", dedupeKey: { [Op.like]: `order:${order.id}:placed:%` } } });
  assert.ok(placed, "shop admin ko naya order");
  assert.equal(placed.content.en.title, `New order #${order.orderNumber}`);
  assert.match(placed.content.en.body, /Ramesh Patil/);
  assert.equal(await Notification.count({ where: { userId: ids.b, type: "order.placed" } }), 0); // doosri shop nahi

  res = await u.a.post(`/orders/${order.id}/status`, { status: "CONFIRMED" });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const conf = await Notification.findOne({ where: { userId: ids.c, dedupeKey: `order:${order.id}:status:CONFIRMED` } });
  assert.equal(conf.link, `/dashboard/orders/details?id=${order.id}`);
  assert.equal(conf.content.hi.title, `ऑर्डर #${order.orderNumber} की पुष्टि हुई`);

  res = await u.a.post("/payments", { orderId: order.id, method: "CASH", amount: 1000 });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  const pay = res.data.payment;
  const got = await Notification.findOne({ where: { userId: ids.c, dedupeKey: `payment:${pay.id}:received` } });
  assert.match(got.content.en.title, /₹1,000/);
  assert.match(got.content.hi.body, /नकद/);
  res = await u.a.post(`/payments/${pay.id}/refund`, { amount: 200, reason: "Kam maal" });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  assert.equal(await Notification.count({ where: { userId: ids.c, type: "payment.refunded" } }), 1);
  // Udhaar = paisa nahi -> suchna nahi
  const before = await Notification.count({ where: { userId: ids.c, type: "payment.received" } });
  await u.a.post("/payments", { orderId: order.id, method: "UDHAAR", amount: 100 });
  assert.equal(await Notification.count({ where: { userId: ids.c, type: "payment.received" } }), before);

  // Customer ne khud cancel kiya -> shop ko, customer ko nahi
  await c.post("/cart/items", { variantId, quantity: 1 });
  const o2 = (await c.post("/orders", { requestId: rid(), fulfillment: "pickup", billingAddress: { name: "Ramesh Patil", phone: "9800000101", address: "Gangapur", city: "Nashik", state: "Maharashtra", pincode: "422013" } })).data.order;
  res = await c.post(`/orders/${o2.id}/cancel`, { reason: "Galti se order" });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const shopNote = await Notification.findOne({ where: { userId: ids.a, type: "order.cancelled" }, order: [["id", "DESC"]] });
  assert.match(shopNote.content.en.body, /Galti se order/);
  assert.equal(await Notification.count({ where: { userId: ids.c, dedupeKey: `order:${o2.id}:status:CANCELLED` } }), 0);
});

test("Twilio report: signature zaroori; outbox row DELIVERED / FAILED, sirf aage", async () => {
  const row = await NotificationDelivery.create({ userId: ids.c, shopId: shop.id, event: "order.status", category: "orders", channel: "SMS", recipient: "+919800000101", body: "x", status: "SENT", provider: "twilio", providerMessageId: "SMnotif0001" });
  const url = `${ENV.PUBLIC_URL}/api/notifications/webhook/twilio`;
  const call = async (params, signature) => {
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": signature ?? twilioSignature(ENV.TWILIO_AUTH_TOKEN, url, params) }, body: new URLSearchParams(params) });
    return { status: r.status, data: await r.json() };
  };
  assert.equal((await call({ MessageSid: "SMnotif0001", MessageStatus: "delivered" }, "bad")).data.code, "WEBHOOK_SIGNATURE_INVALID");
  assert.equal((await call({ MessageSid: "SMnotif0001", MessageStatus: "delivered" })).data.updated, true);
  assert.equal((await call({ MessageSid: "SMnotif0001", MessageStatus: "sent" })).data.updated, false);
  await row.reload();
  assert.equal(row.status, "DELIVERED");
  assert.ok(row.deliveredAt);
});

test("bahar ke raaste: provider band / pata nahi -> row nahi; user inactive -> sirf itihaas", async () => {
  process.env.NOTIFY_WHATSAPP_PROVIDER = "off";
  const n = await sendNotification({ event: "khata.reminder", variant: "due", userId: ids.c2, shopId: shop.id, data: { name: "Suresh", shopName: shop.name, amount: 900, dueDate: "2026-12-30" } });
  const chans = (await NotificationDelivery.findAll({ where: { notificationId: n.id } })).map((d) => d.channel).sort();
  assert.deepEqual(chans, ["EMAIL", "SMS"]);
  assert.match(n.content.en.body, /₹900 due by 30 Dec 2026/);
  assert.ok(!n.content.en.body.includes("{note}"));
  process.env.NOTIFY_WHATSAPP_PROVIDER = "fake";
  await User.update({ status: "blocked" }, { where: { id: ids.c2 } });
  const n2 = await confirmedFor(ids.c2);
  assert.ok(n2);
  assert.equal(await NotificationDelivery.count({ where: { notificationId: n2.id } }), 0);
  await User.update({ status: "active" }, { where: { id: ids.c2 } });
});
