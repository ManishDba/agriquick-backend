// Super Admin panel (/api/platform) + offers (/api/offers) + complaints (/api/complaints) - asli server + DB.
// Sirf SUPER_ADMIN (platform ka custom role bhi nahi), shop suspend (wajah, login band, customer nahi khareed sakta,
// suchna), plans, modules ka runtime switch (core / .env niyam), settings, announcements, offers, shikayatein.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { DOMAIN, cleanup, startServer, sequelize, Shop, Category, Role, Permission, User, createUserWithRole } from "./helpers.js";
import { Product, ProductVariant } from "../src/modules/products/models/index.js";
import { StockItem } from "../src/modules/inventory/models/index.js";
import { Notification } from "../src/modules/notifications/models/index.js";
import { AppSetting } from "../src/modules/theme/index.js";
import { AuditLog } from "../src/modules/audit/models/index.js";
import { Offer } from "../src/modules/offers/index.js";
import { Complaint } from "../src/modules/complaints/index.js";
import { Announcement } from "../src/modules/platform/index.js";
import { todayInIndia } from "../src/modules/invoices/services/invoiceMath.js";
import { addDays } from "../src/modules/khata/services/khataMath.js";

const PORT = 5070;
const ENV = { NOTIFY_CONSOLE_QUIET: "true", NOTIFY_RETRY: "off", PAYMENT_GATEWAY: "mock", STORAGE_DRIVER: "local", FEATURE_SUPPLIERS: "false" };
const TODAY = todayInIndia();

let srv;
let api;
let shopA;
let shopB;
let savedModules;
const u = {};
const ids = {};
let seq = 0;
const rid = () => `test-plat-${Date.now()}-${++seq}`;
const as = (cookie) => ({
  cookie,
  get: (p) => api(p, { cookie }),
  post: (p, body) => api(p, { method: "POST", cookie, body }),
  put: (p, body) => api(p, { method: "PUT", cookie, body }),
  patch: (p, body) => api(p, { method: "PATCH", cookie, body }),
  del: (p) => api(p, { method: "DELETE", cookie }),
});

before(async () => {
  await cleanup();
  savedModules = (await AppSetting.findByPk("platform.modules"))?.value || null;
  srv = await startServer(PORT, ENV);
  api = srv.api;
  shopA = await Shop.create({ name: "Test Shop Plat A", slug: "test-shop-plat-a" });
  shopB = await Shop.create({ name: "Test Shop Plat B", slug: "test-shop-plat-b" });
  const cat = await Category.create({ name: "Test Plat Cat", slug: "test-plat-cat" });
  const p = await Product.create({ name: "Test Plat DAP", slug: "test-plat-dap", categoryId: cat.id, unit: "kg", gstRate: 5, shopId: shopA.id });
  ids.v = (await ProductVariant.create({ productId: p.id, shopId: shopA.id, packSize: 50, sku: "TESTPLAT-50", sellingPrice: 1000 })).id;
  await StockItem.create({ shopId: shopA.id, productId: p.id, variantId: ids.v, quantity: 50 });
  // Platform ka custom role (sab permissions) - phir bhi /platform nahi (sirf SUPER_ADMIN)
  const role = await Role.create({ key: "TEST_PLATFORM_OPS", name: "Test Platform Ops", scope: "platform" });
  await role.setPermissions(await Permission.findAll());
  await createUserWithRole(`pops${DOMAIN}`, "TEST_PLATFORM_OPS", null, { name: "Ops" });
  await createUserWithRole(`pcust${DOMAIN}`, "CUSTOMER", shopA.id, { name: "Plat Customer" });
  await createUserWithRole(`pcust2${DOMAIN}`, "CUSTOMER", shopB.id, { name: "Plat Customer B" });
  await createUserWithRole(`padmin${DOMAIN}`, "SHOP_ADMIN", shopA.id, { name: "Plat Admin A" });
  await createUserWithRole(`padminb${DOMAIN}`, "SHOP_ADMIN", shopB.id, { name: "Plat Admin B" });
  await createUserWithRole(`psuper${DOMAIN}`, "SUPER_ADMIN", null, { name: "Plat Super" });
  for (const [k, email] of [["ops", "pops"], ["c", "pcust"], ["c2", "pcust2"], ["a", "padmin"], ["b", "padminb"], ["s", "psuper"]]) {
    const { cookie, user } = await srv.login(`${email}${DOMAIN}`);
    u[k] = as(cookie);
    ids[k] = user.id;
  }
  await u.c.post("/cart/items", { variantId: ids.v, quantity: 1 });
  const res = await u.c.post("/orders", { requestId: rid(), fulfillment: "pickup", billingAddress: { name: "Plat Customer", phone: "9800000601", address: "Gangapur", city: "Nashik", state: "Maharashtra", pincode: "422013" } });
  ids.order = res.data.order.id;
});

after(async () => {
  srv?.stop();
  // Modules ka switch wapas (doosre test servers par asar na ho)
  if (savedModules) await AppSetting.upsert({ key: "platform.modules", value: savedModules });
  else await AppSetting.destroy({ where: { key: "platform.modules" } });
  await AppSetting.destroy({ where: { key: "platform.general" } });
  await Announcement.destroy({ where: { createdBy: ids.s } });
  await cleanup();
  await sequelize.close();
});

test("/platform sirf SUPER_ADMIN: shop admin, customer, platform ka custom role (sab permissions) - sab 403", async () => {
  for (const k of ["a", "c", "ops"]) {
    const res = await u[k].get("/platform/overview");
    assert.equal(res.status, 403, k);
    assert.equal(res.data.code, k === "ops" ? "SUPER_ADMIN_ONLY" : "SUPER_ADMIN_ONLY");
  }
  assert.equal((await api("/platform/overview")).status, 401);
  assert.equal((await u.a.post("/platform/announcements", { title: "x", message: "y", roles: ["CUSTOMER"] })).status, 403);
  const res = await u.s.get("/platform/overview");
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.overview.shops.total, await Shop.count());
  assert.equal(res.data.overview.users.CUSTOMER, await User.count({ include: [{ association: "role", where: { key: "CUSTOMER" } }] }));
});

test("shop suspend: wajah zaroori; staff ka API band, customer nahi khareed sakta, admin ko suchna, audit; phir chalu", async () => {
  assert.equal((await u.s.patch(`/shops/${shopB.id}/status`, { status: "suspended" })).data.errors.reason, "STATUS_REASON_REQUIRED");
  assert.equal((await u.b.patch(`/shops/${shopB.id}/status`, { status: "suspended", reason: "x" })).status, 403);
  let res = await u.s.patch(`/shops/${shopB.id}/status`, { status: "suspended", reason: "KYC documents pending" });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.deepEqual([res.data.shop.status, res.data.shop.statusReason], ["suspended", "KYC documents pending"]);
  assert.ok(res.data.shop.statusChangedAt);
  assert.equal((await u.b.get("/orders")).data.code, "SHOP_INACTIVE"); // staff band
  assert.equal((await u.c2.get(`/cart/catalog?shopId=${shopB.id}`)).data.code, "SHOP_NOT_FOUND"); // khareed band
  const note = await Notification.findOne({ where: { userId: ids.b, type: "shop.status" } });
  assert.match(note.content.en.body, /KYC documents pending/);
  const log = await AuditLog.findOne({ where: { entity: "Shop", recordId: String(shopB.id), action: "UPDATE" }, order: [["id", "DESC"]] });
  assert.deepEqual([log.oldValues.status, log.newValues.status, log.userId], ["active", "suspended", ids.s]);
  assert.equal((await u.s.get("/shops?status=suspended")).data.shops.filter((s) => s.id === shopB.id).length, 1);
  res = await u.s.patch(`/shops/${shopB.id}/status`, { status: "active" });
  assert.deepEqual([res.data.shop.status, res.data.shop.statusReason], ["active", null]);
  assert.equal((await u.b.get("/orders")).status, 200);
});

test("plans (future-ready): shop ka plan / haalat / kab tak; galat plan 400; ginti", async () => {
  let res = await u.s.patch(`/platform/shops/${shopA.id}/plan`, { plan: "pro", planStatus: "trial", planExpiresAt: addDays(TODAY, 30) });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.deepEqual([res.data.shop.plan, res.data.shop.planStatus], ["pro", "trial"]);
  assert.ok(res.data.shop.planExpiresAt);
  assert.equal((await u.s.patch(`/platform/shops/${shopA.id}/plan`, { plan: "gold" })).data.errors.plan, "PLAN_INVALID");
  assert.equal((await u.s.patch(`/platform/shops/99999999/plan`, { plan: "pro" })).status, 404);
  res = await u.s.get("/platform/plans");
  assert.ok(res.data.plans.find((p) => p.key === "pro").shops >= 1);
  assert.equal((await u.s.get(`/shops/${shopA.id}`)).data.shop.plan, "pro");
});

test("modules: core band nahi; reviews band -> API 404 + /modules mein nahi; .env band ko chalu nahi; wapas chalu", async () => {
  let res = await u.s.get("/platform/modules");
  const find = (name) => res.data.modules.find((m) => m.name === name);
  assert.deepEqual([find("authentication").core, find("suppliers").envEnabled, find("reviews").enabled], [true, false, true]);
  assert.equal((await u.s.put("/platform/modules/shops", { enabled: false })).data.code, "MODULE_CORE");
  assert.equal((await u.s.put("/platform/modules/suppliers", { enabled: true })).data.code, "MODULE_ENV_DISABLED");
  assert.equal((await u.s.put("/platform/modules/nope", { enabled: false })).status, 404);
  res = await u.s.put("/platform/modules/reviews", { enabled: false });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(find("reviews").enabled, false);
  assert.equal((await u.c.get("/reviews/summary?productIds=1")).data.code, "MODULE_DISABLED");
  assert.ok(!(await api("/modules")).data.modules.includes("reviews"));
  res = await u.s.put("/platform/modules/reviews", { enabled: true });
  assert.equal((await u.c.get("/reviews/summary?productIds=1")).status, 200);
  assert.ok((await api("/modules")).data.modules.includes("reviews"));
});

test("platform settings: padhna / badalna + validation", async () => {
  let res = await u.s.get("/platform/settings");
  assert.equal(res.data.settings.platformName, "AgriQuick");
  res = await u.s.put("/platform/settings", { supportEmail: "bad", supportPhone: "12" });
  assert.deepEqual([res.data.errors.supportEmail, res.data.errors.supportPhone], ["EMAIL_INVALID", "PHONE_INVALID"]);
  res = await u.s.put("/platform/settings", { supportEmail: "help@agriquick.in", supportPhone: "9800000000", maintenanceMessage: "Sunday 2-4 AM maintenance" });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.deepEqual([res.data.settings.supportEmail, res.data.settings.supportPhone, res.data.settings.platformName], ["help@agriquick.in", "+919800000000", "AgriQuick"]);
});

test("announcement: chune role + shop ke active users ko (notifications se); ginti; itihaas", async () => {
  let res = await u.s.post("/platform/announcements", { title: "Kharif sale", message: "New seeds have arrived.", roles: ["CUSTOMER"], shopId: shopA.id });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  const expected = await User.count({ where: { shopId: shopA.id, status: "active" }, include: [{ association: "role", where: { key: "CUSTOMER" } }] });
  assert.equal(res.data.announcement.recipients, expected);
  const n = await Notification.findOne({ where: { userId: ids.c, type: "platform.announcement" } });
  assert.deepEqual([n.content.en.title, n.content.en.body], ["Kharif sale", "New seeds have arrived."]);
  assert.equal(await Notification.count({ where: { userId: [ids.a, ids.c2], type: "platform.announcement" } }), 0);
  assert.equal((await u.s.post("/platform/announcements", { title: "x", message: "y", roles: ["SUPER_ADMIN"] })).data.errors.roles, "ROLES_INVALID");
  res = await u.s.get("/platform/announcements");
  assert.equal(res.data.announcements[0].title, "Kharif sale");
});

test("offers: super admin (sab shops / ek shop), shop admin apni shop; code unique; customer ko chalu offers", async () => {
  const base = { discountType: "PERCENT", discountValue: 10, startsAt: TODAY, endsAt: addDays(TODAY, 10) };
  let res = await u.s.post("/offers", { ...base, title: "Platform 10%", code: "TESTPLAT10" });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  assert.deepEqual([res.data.offer.shop, res.data.offer.state], [null, "active"]);
  ids.platformOffer = res.data.offer.id;
  assert.equal((await u.s.post("/offers", { ...base, title: "Dup", code: "testplat10" })).data.code, "OFFER_CODE_TAKEN");
  res = await u.a.post("/offers", { ...base, title: "Shop A flat", discountType: "FLAT", discountValue: 50, shopId: shopB.id });
  assert.equal(res.data.offer.shop.id, shopA.id); // shop admin: hamesha apni shop
  ids.shopOffer = res.data.offer.id;
  await u.s.post("/offers", { ...base, title: "Shop B only", shopId: shopB.id });
  await u.s.post("/offers", { ...base, title: "Future", startsAt: addDays(TODAY, 5), endsAt: addDays(TODAY, 9) });
  assert.equal((await u.s.post("/offers", { ...base, title: "Too much", discountValue: 95 })).data.errors.discountValue, "DISCOUNT_TOO_HIGH");
  assert.equal((await u.s.post("/offers", { ...base, title: "Bad dates", startsAt: TODAY, endsAt: addDays(TODAY, -1) })).data.errors.endsAt, "OFFER_DATES_INVALID");
  assert.equal((await u.c.post("/offers", { ...base, title: "x" })).status, 403);

  res = await u.a.get("/offers");
  assert.deepEqual(res.data.offers.map((o) => o.id), [ids.shopOffer]);
  assert.equal((await u.a.patch(`/offers/${ids.platformOffer}`, { active: false })).status, 404);
  res = await u.c.get(`/offers/active?shopId=${shopA.id}`);
  const titles = res.data.offers.map((o) => o.title).sort();
  assert.deepEqual(titles, ["Platform 10%", "Shop A flat"]);
  res = await u.s.get("/offers?state=scheduled");
  assert.ok(res.data.offers.every((o) => o.state === "scheduled") && res.data.offers.some((o) => o.title === "Future"));
  res = await u.s.patch(`/offers/${ids.platformOffer}`, { active: false });
  assert.equal(res.data.offer.state, "inactive");
  assert.equal((await u.s.del(`/offers/${ids.shopOffer}`)).data.deleted, true);
  await Offer.destroy({ where: { code: "TESTPLAT10" } });
  await Offer.destroy({ where: { title: ["Future"], shopId: null } });
});

test("shikayat: customer apne order par; shop admin jawab (internal note chhupa) / haalat; customer dobara khole / band kare; pahunch", async () => {
  assert.equal((await u.c2.post("/complaints", { category: "ORDER", subject: "x", description: "y", orderId: ids.order })).data.code, "ORDER_NOT_FOUND");
  assert.equal((await u.c.post("/complaints", { category: "FOOD", subject: "", description: "" })).status, 400);
  let res = await u.c.post("/complaints", { category: "ORDER", subject: "Wrong pack delivered", description: "I got 25 kg instead of 50 kg.", orderId: ids.order });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  const c = res.data.complaint;
  assert.deepEqual([c.shop.id, c.order.id, c.status, c.priority], [shopA.id, ids.order, "OPEN", "MEDIUM"]);
  assert.match(c.number, /^CMP-\d{5}$/);
  ids.cmp = c.id;
  assert.ok(await Notification.findOne({ where: { userId: ids.a, type: "complaint.new" } }));

  assert.equal((await u.b.get(`/complaints/${ids.cmp}`)).status, 404); // doosri shop
  assert.equal((await u.c2.get(`/complaints/${ids.cmp}`)).status, 404); // doosra customer
  await u.a.post(`/complaints/${ids.cmp}/messages`, { message: "Check with godown first", internal: true });
  res = await u.a.post(`/complaints/${ids.cmp}/messages`, { message: "Sorry! We will replace it today." });
  assert.equal(res.data.complaint.status, "IN_PROGRESS");
  assert.ok(await Notification.findOne({ where: { userId: ids.c, type: "complaint.reply" } }));
  res = await u.c.get(`/complaints/${ids.cmp}`);
  assert.deepEqual(res.data.complaint.messages.map((m) => m.message), ["Sorry! We will replace it today."]); // internal nahi
  assert.equal(res.data.complaint.customer, undefined);

  assert.equal((await u.c.patch(`/complaints/${ids.cmp}`, { priority: "HIGH" })).status, 403);
  res = await u.a.patch(`/complaints/${ids.cmp}`, { status: "RESOLVED", priority: "HIGH" });
  assert.deepEqual([res.data.complaint.status, res.data.complaint.priority], ["RESOLVED", "HIGH"]);
  assert.ok(res.data.complaint.resolvedAt);
  res = await u.c.post(`/complaints/${ids.cmp}/messages`, { message: "Still not replaced." });
  assert.equal(res.data.complaint.status, "OPEN"); // customer santusht nahi -> phir khuli
  res = await u.c.patch(`/complaints/${ids.cmp}`, { status: "CLOSED" });
  assert.equal(res.data.complaint.status, "CLOSED");
  assert.equal((await u.a.post(`/complaints/${ids.cmp}/messages`, { message: "x" })).data.code, "COMPLAINT_CLOSED");

  res = await u.s.get(`/complaints?shopId=${shopA.id}&status=CLOSED`);
  assert.ok(res.data.complaints.some((x) => x.id === ids.cmp));
  assert.equal(res.data.counts.CLOSED >= 1, true);
  assert.equal((await u.b.get("/complaints")).data.complaints.length, 0);
  assert.deepEqual((await u.c.get("/complaints")).data.complaints.map((x) => x.id), [ids.cmp]);
  assert.equal((await u.a.post("/complaints", { category: "OTHER", subject: "x", description: "y" })).status, 403); // shop admin nahi kholta
});

test("admin dashboard: shops / shikayat / activity widgets (DB se)", async () => {
  await u.c.post("/complaints", { category: "DELIVERY", subject: "Late", description: "Order is late" });
  const res = await u.s.get("/dashboard?widgets=shopsStatus,complaints,activity");
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const w = res.data.widgets;
  assert.equal(w.shopsStatus.data.active, await Shop.count({ where: { status: "active" } }));
  assert.equal(w.complaints.data.counts.OPEN, await Complaint.count({ where: { status: "OPEN" } }));
  assert.ok(w.activity.data.logs.length > 0);
  assert.equal((await u.a.get("/dashboard?widgets=shopsStatus")).data.widgets.shopsStatus.error.code, "WIDGET_NOT_AVAILABLE");
});
