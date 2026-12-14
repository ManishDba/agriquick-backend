// Payment history + due reminders (/api/collections) - asli server + asli database.
// History = payments + khata (dohraav nahi), filters, PDF report, khata receipt, dues (overdue / upcoming / orders),
// reminders (dedupe, recipient / channel niyam, ek saath kai click), auto sweep (scheduling), Twilio delivery callback.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { DOMAIN, cleanup, startServer, sequelize, Shop, Category, createUserWithRole } from "./helpers.js";
import { Product, ProductVariant } from "../src/modules/products/models/index.js";
import { StockItem } from "../src/modules/inventory/models/index.js";
import { Payment } from "../src/modules/payments/models/index.js";
import { KhataEntry, KhataAccount } from "../src/modules/khata/models/index.js";
import { Reminder } from "../src/modules/collections/models/index.js";
import { runReminderSweep } from "../src/modules/collections/services/reminder.service.js";
import { twilioSignature } from "../src/modules/collections/services/channels/twilio.channel.js";
import { todayInIndia } from "../src/modules/invoices/services/invoiceMath.js";
import { addDays } from "../src/modules/khata/services/khataMath.js";

const PORT = 5079;
const ENV = {
  PAYMENT_GATEWAY: "mock",
  REMINDER_WHATSAPP_PROVIDER: "console",
  REMINDER_SMS_PROVIDER: "console",
  REMINDER_EMAIL_PROVIDER: "console",
  REMINDER_AUTO: "off",
  TWILIO_AUTH_TOKEN: "test_twilio_token",
  PUBLIC_URL: `http://localhost:${PORT}`,
};
Object.assign(process.env, ENV); // sweep isi test process mein chalta hai

let srv;
let api;
let login;
let shopA;
let shopB;
let variantId;
const u = {};
const ids = {};
let seq = 0;
const TODAY = todayInIndia();
const rid = () => `test-coll-${Date.now()}-${++seq}`;
const as = (cookie) => ({
  cookie,
  get: (path) => api(path, { cookie }),
  post: (path, body) => api(path, { method: "POST", cookie, body }),
  put: (path, body) => api(path, { method: "PUT", cookie, body }),
  patch: (path, body) => api(path, { method: "PATCH", cookie, body }),
});
const order = async (who, qty, name = "Ramesh Kulkarni") => {
  await who.post("/cart/items", { variantId, quantity: qty });
  const res = await who.post("/orders", { requestId: rid(), fulfillment: "pickup", billingAddress: { name, phone: "9822045190", address: "Wagholi", city: "Wagholi", state: "Maharashtra", pincode: "412207" } });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return res.data.order;
};
const pdf = async (cookie, path) => {
  const res = await fetch(`${srv.base}${path}`, { headers: { cookie } });
  return { status: res.status, buf: Buffer.from(await res.arrayBuffer()) };
};

before(async () => {
  await cleanup();
  srv = await startServer(PORT, ENV);
  ({ api, login } = srv);
  shopA = await Shop.create({ name: "Test Shop Coll A", slug: "test-shop-coll-a", city: "Pune", state: "Maharashtra" });
  shopB = await Shop.create({ name: "Test Shop Coll B", slug: "test-shop-coll-b" });
  const cat = await Category.create({ name: "Test Coll Cat", slug: "test-coll-cat" });
  const p = await Product.create({ name: "Test Coll Urea", slug: "test-coll-urea", categoryId: cat.id, unit: "kg", gstRate: 5, shopId: shopA.id });
  variantId = (await ProductVariant.create({ productId: p.id, shopId: shopA.id, packSize: 45, sku: "TESTCOLL-45", sellingPrice: 300 })).id;
  await StockItem.create({ shopId: shopA.id, productId: p.id, variantId, quantity: 100 });
  await createUserWithRole(`cust${DOMAIN}`, "CUSTOMER", shopA.id, { name: "Ramesh", phone: "+919822045190", language: "en" });
  await createUserWithRole(`cust2${DOMAIN}`, "CUSTOMER", shopA.id, { name: "Suresh" });
  await createUserWithRole(`admin${DOMAIN}`, "SHOP_ADMIN", shopA.id);
  await createUserWithRole(`adminb${DOMAIN}`, "SHOP_ADMIN", shopB.id);
  await createUserWithRole(`dp${DOMAIN}`, "DELIVERY_PARTNER", shopA.id);
  await createUserWithRole(`super${DOMAIN}`, "SUPER_ADMIN");
  for (const [k, email] of [["c", "cust"], ["c2", "cust2"], ["a", "admin"], ["b", "adminb"], ["dp", "dp"], ["s", "super"]]) {
    u[k] = as((await login(`${email}${DOMAIN}`)).cookie);
  }
  ids.c = (await u.c.get("/auth/me")).data.user.id;
});

after(async () => {
  srv?.stop();
  await cleanup();
  await sequelize.close();
});

test("pahunch: bina login 401; delivery ko history nahi; customer reminder / settings nahi", async () => {
  assert.equal((await api("/collections/history")).status, 401);
  assert.equal((await u.dp.get("/collections/history")).status, 403);
  assert.equal((await u.c.post("/collections/reminders", { accountId: 1, channels: ["sms"] })).status, 403);
  assert.equal((await u.c.get("/collections/reminders/settings")).status, 403);
});

test("history: order payments + refund + khata wasooli + ulti entry ek list mein; dohraav nahi; filters", async () => {
  const o1 = await order(u.c, 3); // 900
  await u.a.post("/payments", { orderId: o1.id, method: "CASH", amount: 500 });
  const upi = (await u.a.post("/payments", { orderId: o1.id, method: "UPI", amount: 400, transactionId: "UPICOLL001" })).data.payment;
  await u.a.post(`/payments/${upi.id}/refund`, { amount: 100, reason: "Kam maal" });
  const o2 = await order(u.c, 2); // 600 udhaar -> khata
  await u.a.post("/payments", { orderId: o2.id, method: "UDHAAR", amount: 600 });
  ids.ramesh = (await KhataAccount.findOne({ where: { shopId: shopA.id, customerId: ids.c } })).id;
  ids.khataPay = (await u.a.post(`/khata/accounts/${ids.ramesh}/entries`, { requestId: rid(), kind: "payment", amount: 200, method: "CASH" })).data.entry.id;
  ids.ulta = (await u.a.post("/khata/accounts", { name: "Ulta Test" })).data.account.id; // galat payment + ulti entry (saaf rehta hai)
  const wrong = (await u.a.post(`/khata/accounts/${ids.ulta}/entries`, { requestId: rid(), kind: "payment", amount: 50, method: "UPI", transactionId: "UPIKH777" })).data.entry.id;
  await u.a.post(`/khata/entries/${wrong}/reverse`, { reason: "Galat khate mein" });
  ids.o3 = (await order(u.c2, 1, "Suresh Patil")).id; // COD, paisa baaki (history mein nahi, dues mein)

  let res = await u.a.get("/collections/history?limit=100");
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const h = res.data.history;
  assert.deepEqual(h.map((x) => [x.source, x.method, x.amount, x.status]).sort(), [
    ["khata", "CASH", 200, "PAID"],
    ["khata", "UPI", 50, "REVERSED"],
    ["order", "CASH", 500, "PAID"],
    ["order", "UDHAAR", 600, "PAID"],
    ["order", "UPI", 100, "REFUNDED"],
    ["order", "UPI", 400, "PAID"],
  ]);
  // Dohraav nahi: history = payments rows + khata payment entries (naye records nahi bane)
  const real = (await Payment.count({ where: { shopId: shopA.id } })) + (await KhataEntry.count({ where: { shopId: shopA.id, kind: "payment" } }));
  assert.equal(res.data.pagination.total, real);
  const s = res.data.summary;
  assert.deepEqual([s.collected.amount, s.udhaar.amount, s.refunded.amount, s.reversed.amount, s.byMethod.CASH], [1100, 600, 100, 50, 700]);
  assert.equal(h.find((x) => x.method === "UPI" && x.status === "PAID").order.orderNumber, o1.orderNumber);
  assert.equal(h.find((x) => x.source === "khata" && x.status === "PAID").ref, `KH-${String(ids.khataPay).padStart(5, "0")}`);

  const count = async (q) => (await u.a.get(`/collections/history?${q}`)).data.pagination.total;
  assert.equal(await count("method=CASH"), 2);
  assert.equal(await count("source=khata"), 2);
  assert.equal(await count("status=REFUNDED"), 1);
  assert.equal(await count(`customerId=${ids.c}`), 5); // "Ulta Test" khata app customer se juda nahi
  assert.equal(await count("search=UPICOLL001"), 1);
  assert.equal(await count(`from=${addDays(TODAY, 1)}`), 0);
  assert.equal(await count(`from=${TODAY}&to=${TODAY}`), 6);
  assert.equal((await u.a.get("/collections/history?status=LOST")).data.errors.status, "STATUS_INVALID");
  assert.equal((await u.a.get(`/collections/history?from=${TODAY}&to=${addDays(TODAY, -1)}`)).data.errors.to, "DATE_RANGE_INVALID");
  // Customer: apni hi; doosra customer: kuch nahi; doosri shop: kuch nahi; platform: shop filter
  assert.equal((await u.c.get("/collections/history?limit=100")).data.pagination.total, 5);
  assert.equal((await u.c2.get("/collections/history")).data.pagination.total, 0);
  assert.equal((await u.b.get("/collections/history")).data.pagination.total, 0);
  assert.equal((await u.s.get(`/collections/history?shopId=${shopA.id}`)).data.pagination.total, 6);
});

test("PDF: history report (filters ke saath) + khata wasooli receipt; sirf apna", async () => {
  let res = await pdf(u.a.cookie, `/collections/history/report?from=${TODAY}&status=PAID`);
  assert.equal(res.status, 200);
  assert.equal(res.buf.subarray(0, 5).toString(), "%PDF-");
  assert.ok(res.buf.toString("latin1").includes("(Payment history report)"));
  assert.equal((await pdf(u.c.cookie, "/collections/history/report")).status, 200);
  assert.equal((await pdf(u.dp.cookie, "/collections/history/report")).status, 403);

  res = await pdf(u.c.cookie, `/collections/receipts/khata/${ids.khataPay}`);
  assert.equal(res.status, 200);
  assert.ok(res.buf.toString("latin1").includes(`(Khata receipt KH-${String(ids.khataPay).padStart(5, "0")})`));
  assert.equal((await pdf(u.c2.cookie, `/collections/receipts/khata/${ids.khataPay}`)).status, 404);
  assert.equal((await pdf(u.b.cookie, `/collections/receipts/khata/${ids.khataPay}`)).status, 404);
  const udhar = await KhataEntry.findOne({ where: { accountId: ids.ramesh, kind: "udhar" } });
  assert.equal((await pdf(u.a.cookie, `/collections/receipts/khata/${udhar.id}`)).status, 404); // udhar ki receipt nahi
});

test("dues: overdue / upcoming / sab (khata FIFO) + orders ka baaki; customer apna", async () => {
  const mk = (body) => u.a.post("/khata/accounts", body);
  ids.datta = (await mk({ name: "Dattatray More", village: "Uruli", creditDays: 15, openingBalance: 1000, openingDate: addDays(TODAY, -40) })).data.account.id;
  ids.soon = (await mk({ name: "Ganesh Pawar", phone: "9822077777", village: "Lonikand" })).data.account.id;
  await u.a.post(`/khata/accounts/${ids.soon}/entries`, { requestId: rid(), kind: "udhar", amount: 300, description: "Beej", dueDate: addDays(TODAY, 3) });
  ids.clear = (await mk({ name: "Saaf Khata" })).data.account.id;

  let res = await u.a.get("/collections/dues");
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const t = res.data.totals;
  assert.deepEqual([t.outstanding.amount, t.outstanding.count, t.overdue.amount, t.overdue.count, t.upcoming.amount, t.upcoming.count], [1700, 3, 1000, 1, 300, 1]);
  // Suresh ka COD order (300) + Ramesh ka pehla order (refund ke baad 100 baaki)
  assert.deepEqual([t.orders.count, t.orders.amount], [2, 400]);
  assert.ok(res.data.orders.some((o) => o.id === ids.o3 && o.amountDue === 300));
  assert.deepEqual(res.data.accounts.map((a) => a.id), [ids.datta, ids.soon, ids.ramesh]); // sabse purana overdue pehle
  assert.deepEqual((await u.a.get("/collections/dues?filter=overdue")).data.accounts.map((a) => a.id), [ids.datta]);
  assert.deepEqual((await u.a.get("/collections/dues?filter=upcoming")).data.accounts.map((a) => a.id), [ids.soon]);
  assert.deepEqual((await u.a.get("/collections/dues?filter=upcoming&withinDays=60")).data.accounts.map((a) => a.id), [ids.soon, ids.ramesh]);
  assert.equal((await u.a.get("/collections/dues?withinDays=999")).data.errors.withinDays, "WITHIN_DAYS_INVALID");
  // Customer: apna khata (Ramesh 400) + apna order (refund ke baad 100 baaki)
  res = await u.c.get("/collections/dues");
  assert.deepEqual([res.data.accounts.map((a) => a.id), res.data.totals.outstanding.amount, res.data.orders.length], [[ids.ramesh], 400, 1]);
  assert.equal((await u.c2.get("/collections/dues")).data.orders[0].id, ids.o3);
  assert.equal((await u.b.get("/collections/dues")).data.totals.outstanding.count, 0);
});

test("reminder (haath se): preview, recipient / channel niyam, din mein ek (dobara + ek saath), itihaas", async () => {
  let res = await u.a.get(`/collections/reminders/preview?accountId=${ids.datta}`);
  assert.equal(res.status, 200);
  assert.match(res.data.preview.message, /Dattatray More/);
  assert.deepEqual(res.data.preview.channels.map((c) => [c.channel, c.enabled, c.available, c.recipient]), [["whatsapp", true, true, null], ["sms", true, true, null], ["email", false, true, null]]);
  assert.equal((await u.a.post("/collections/reminders", { accountId: ids.datta, channels: ["whatsapp"] })).data.code, "REMINDER_NO_PHONE");
  assert.equal((await u.a.post("/collections/reminders", { accountId: ids.datta, channels: ["email"] })).data.code, "CHANNEL_UNAVAILABLE"); // shop ne chalu nahi kiya
  assert.equal((await u.a.post("/collections/reminders", { accountId: ids.datta, channels: [] })).data.errors.channels, "CHANNELS_REQUIRED");
  assert.equal((await u.a.post("/collections/reminders", { accountId: ids.clear, channels: ["sms"] })).data.code, "NOTHING_DUE");
  assert.equal((await u.b.post("/collections/reminders", { accountId: ids.datta, channels: ["sms"] })).status, 404);

  await u.a.patch(`/khata/accounts/${ids.datta}`, { phone: "9822066666" });
  res = await u.a.post("/collections/reminders", { accountId: ids.datta, channels: ["whatsapp", "sms"], note: "Kal tak de dena" });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  assert.deepEqual(res.data.results.map((r) => [r.channel, r.duplicate, r.reminder.status, r.reminder.recipient, r.reminder.reason]), [
    ["whatsapp", false, "SENT", "+919822066666", "manual"],
    ["sms", false, "SENT", "+919822066666", "manual"],
  ]);
  assert.match(res.data.results[0].reminder.message, /Kal tak de dena/);
  assert.match(res.data.results[0].reminder.message, /बाकी/); // shop ki bhasha hi (khata app customer se juda nahi)
  assert.equal((await u.a.post("/collections/reminders", { accountId: ids.datta, channels: ["sms"] })).data.code, "REMINDER_ALREADY_SENT");
  assert.equal((await u.a.get(`/collections/reminders/preview?accountId=${ids.datta}`)).data.preview.channels[1].sentToday, true);

  // Email chalu; app customer (Ramesh, English) ko email + ek saath 3 click -> ek hi
  assert.equal((await u.a.put("/collections/reminders/settings", { beforeDueDays: 99 })).data.errors.beforeDueDays, "BEFORE_DUE_DAYS_INVALID");
  res = await u.a.put("/collections/reminders/settings", { channels: ["whatsapp", "sms", "email"] });
  assert.deepEqual(res.data.settings.channels, ["whatsapp", "sms", "email"]);
  assert.equal((await u.a.post("/collections/reminders", { accountId: ids.datta, channels: ["email"] })).data.code, "REMINDER_NO_EMAIL");
  const results = await Promise.all([1, 2, 3].map(() => u.a.post("/collections/reminders", { accountId: ids.ramesh, channels: ["email"] })));
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409, 409]);
  assert.equal(await Reminder.count({ where: { accountId: ids.ramesh, channel: "email" } }), 1);
  const email = results.find((r) => r.status === 201).data.results[0].reminder;
  assert.equal(email.recipient, `cust${DOMAIN}`);
  assert.match(email.message, /Your khata at Test Shop Coll A has/); // customer ki bhasha (en)
  // App ke andar bhi (notifications): ek reminder = ek suchna, 3 click par bhi
  const inApp = (await u.c.get("/notifications?category=khata")).data.notifications;
  assert.deepEqual(inApp.map((n) => [n.type, n.link]), [["khata.reminder", "/dashboard/khata"]]);
  assert.match(inApp[0].content.en.body, /Your khata at Test Shop Coll A has/);
  // Customer ne khata ka SMS band kiya -> us raaste par reminder nahi
  await u.c.put("/notifications/preferences", { categories: { khata: { SMS: false } } });
  assert.equal((await u.a.get(`/collections/reminders/preview?accountId=${ids.ramesh}`)).data.preview.channels.find((c) => c.channel === "sms").optedOut, true);
  assert.equal((await u.a.post("/collections/reminders", { accountId: ids.ramesh, channels: ["sms"] })).data.errors.channels, "REMINDER_OPTED_OUT");
  await u.c.put("/notifications/preferences", { categories: { khata: { SMS: true } } });

  // Itihaas: shop sab, filters; customer sirf apne
  res = await u.a.get("/collections/reminders");
  assert.equal(res.data.pagination.total, 3);
  assert.equal((await u.a.get("/collections/reminders?channel=sms")).data.reminders.length, 1);
  assert.equal((await u.a.get(`/collections/reminders?accountId=${ids.ramesh}`)).data.reminders[0].sentBy.id !== undefined, true);
  assert.deepEqual((await u.c.get("/collections/reminders")).data.reminders.map((r) => r.channel), ["email"]);
  assert.equal((await u.c2.get("/collections/reminders")).data.pagination.total, 0);
  // Dues list par aakhri reminder
  const due = (await u.a.get("/collections/dues")).data.accounts.find((a) => a.id === ids.datta);
  assert.equal(due.lastReminder.reason, "manual");
});

test("auto reminder (scheduler): din ke ghante, overdue + due paas; dobara sweep -> sab duplicate", async () => {
  const at = (hh) => new Date(`${TODAY}T${hh}:00:00+05:30`);
  assert.equal((await runReminderSweep({ now: at(10), shopIds: [shopA.id] })).shops, 0); // auto band
  const res = await u.a.put("/collections/reminders/settings", { autoEnabled: true, beforeDueDays: 5, overdueEveryDays: 7, channels: ["whatsapp", "sms"] });
  assert.equal(res.data.settings.autoEnabled, true);

  assert.equal((await runReminderSweep({ now: at(22), shopIds: [shopA.id] })).outsideHours, true); // raat ko nahi
  let stats = await runReminderSweep({ now: at(10), shopIds: [shopA.id] });
  // Datta (overdue) + Ganesh (3 din mein due) -> 2 khate x 2 raaste; Ramesh 30 din baad (nahi)
  assert.deepEqual([stats.accounts, stats.sent, stats.duplicates, stats.failed], [2, 4, 0, 0]);
  const reasons = await Reminder.findAll({ where: { shopId: shopA.id, sentBy: null }, attributes: ["accountId", "reason", "channel"] });
  assert.deepEqual(reasons.map((r) => [r.accountId, r.reason]).sort(), [[ids.datta, "overdue"], [ids.datta, "overdue"], [ids.soon, "before_due"], [ids.soon, "before_due"]].sort());
  stats = await runReminderSweep({ now: at(15), shopIds: [shopA.id] }); // usi din dobara
  assert.deepEqual([stats.sent, stats.duplicates], [0, 4]);
  assert.equal(await Reminder.count({ where: { shopId: shopA.id, sentBy: null } }), 4);
});

test("Twilio delivery callback: signature zaroori, haalat sirf aage (DELIVERED -> SENT nahi)", async () => {
  const r = await Reminder.create({
    shopId: shopA.id, accountId: ids.datta, channel: "sms", reason: "manual", recipient: "+919822066666", message: "x", amount: 1000,
    status: "QUEUED", provider: "twilio", providerMessageId: "SMtest0001", dedupeKey: `test:twilio:${Date.now()}`,
  });
  const url = `${ENV.PUBLIC_URL}/api/collections/reminders/webhook/twilio`;
  const call = async (params, signature) => {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": signature ?? twilioSignature(ENV.TWILIO_AUTH_TOKEN, url, params) },
      body: new URLSearchParams(params),
    });
    return { status: res.status, data: await res.json() };
  };
  assert.equal((await call({ MessageSid: "SMtest0001", MessageStatus: "delivered" }, "bad")).data.code, "WEBHOOK_SIGNATURE_INVALID");
  assert.equal((await call({ MessageSid: "SMtest0001", MessageStatus: "sent" })).data.updated, true);
  assert.equal((await call({ MessageSid: "SMtest0001", MessageStatus: "delivered" })).data.updated, true);
  assert.equal((await call({ MessageSid: "SMtest0001", MessageStatus: "sent" })).data.updated, false); // peeche nahi
  await r.reload();
  assert.equal(r.status, "DELIVERED");
  assert.ok(r.deliveredAt);
  assert.equal((await call({ MessageSid: "SMunknown", MessageStatus: "delivered" })).data.updated, false);
  // Fail callback (doosra message)
  await Reminder.create({ shopId: shopA.id, accountId: ids.datta, channel: "whatsapp", reason: "manual", recipient: "+919822066666", message: "x", amount: 1000, status: "QUEUED", provider: "twilio", providerMessageId: "SMtest0002", dedupeKey: `test:twilio2:${Date.now()}` });
  await call({ MessageSid: "SMtest0002", MessageStatus: "undelivered", ErrorCode: "63016" });
  const failed = await Reminder.findOne({ where: { providerMessageId: "SMtest0002" } });
  assert.deepEqual([failed.status, failed.error], ["FAILED", "Twilio 63016"]);
});
