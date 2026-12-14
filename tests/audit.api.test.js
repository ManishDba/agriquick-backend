// Activity & Audit Logs (/api/audit) - asli server + asli database.
// Login / fail / logout, CREATE / UPDATE (purana + naya) / DELETE, ORDER, PAYMENT, STOCK - kaun, kis shop, IP;
// password / OTP / token / payment reference nahi; rollback = log nahi; logs badal / mit nahi sakte;
// shop admin sirf apni shop, super admin sab; filters, pages, CSV (formula se bachav) / PDF.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { DOMAIN, cleanup, startServer, sequelize, Shop, Category, createUserWithRole, createOtp } from "./helpers.js";
import { AuditLog } from "../src/modules/audit/models/index.js";

const PORT = 5071;
const ENV = { NOTIFY_CONSOLE_QUIET: "true", NOTIFY_RETRY: "off", PAYMENT_GATEWAY: "mock", STORAGE_DRIVER: "local" };

let srv;
let api;
let shopA;
let shopB;
const u = {};
const ids = {};
let seq = 0;
const rid = () => `test-audit-${Date.now()}-${++seq}`;
const as = (cookie) => ({
  cookie,
  get: (p) => api(p, { cookie }),
  post: (p, body) => api(p, { method: "POST", cookie, body }),
  patch: (p, body) => api(p, { method: "PATCH", cookie, body }),
  put: (p, body) => api(p, { method: "PUT", cookie, body }),
  del: (p) => api(p, { method: "DELETE", cookie }),
});
const lastLog = (where) => AuditLog.findOne({ where, order: [["id", "DESC"]] });

before(async () => {
  await cleanup();
  srv = await startServer(PORT, ENV);
  api = srv.api;
  shopA = await Shop.create({ name: "Test Shop Audit A", slug: "test-shop-audit-a" });
  shopB = await Shop.create({ name: "Test Shop Audit B", slug: "test-shop-audit-b" });
  ids.cat = (await Category.create({ name: "Test Audit Cat", slug: "test-audit-cat" })).id;
  await createUserWithRole(`acust${DOMAIN}`, "CUSTOMER", shopA.id, { name: "Audit Customer" });
  await createUserWithRole(`aadmin${DOMAIN}`, "SHOP_ADMIN", shopA.id, { name: "Audit Admin A" });
  await createUserWithRole(`aadminb${DOMAIN}`, "SHOP_ADMIN", shopB.id, { name: "Audit Admin B" });
  await createUserWithRole(`asuper${DOMAIN}`, "SUPER_ADMIN", null, { name: "Audit Super" });
  for (const [k, email] of [["c", "acust"], ["a", "aadmin"], ["b", "aadminb"], ["s", "asuper"]]) {
    const { cookie, user } = await srv.login(`${email}${DOMAIN}`);
    u[k] = as(cookie);
    ids[k] = user.id;
  }
});

after(async () => {
  srv?.stop();
  await cleanup();
  await sequelize.close();
});

test("login / galat OTP / logout: kaun, IP, kab - OTP kahin nahi; login par lastLoginAt ka UPDATE nahi", async () => {
  const login = await lastLog({ userId: ids.a, action: "LOGIN" });
  assert.ok(login, "login log");
  assert.deepEqual([login.module, login.role, login.shopId, login.entity, login.recordId], ["auth", "SHOP_ADMIN", shopA.id, "User", String(ids.a)]);
  assert.ok(login.ip, "ip");
  assert.equal(login.path, "/api/auth/otp/verify");
  assert.equal(await AuditLog.count({ where: { entity: "User", recordId: String(ids.a), action: "UPDATE" } }), 0);

  const email = `afail${DOMAIN}`; // naya user: OTP ka cooldown nahi
  await createUserWithRole(email, "CUSTOMER", shopA.id, { name: "Audit Fail" });
  const { code } = await createOtp({ identifier: email, channel: "email" });
  const wrong = code === "000000" ? "111111" : "000000";
  const bad = await api("/auth/otp/verify", { method: "POST", body: { identifier: email, code: wrong } });
  assert.equal(bad.status, 400, JSON.stringify(bad.data));
  assert.equal(bad.data.code, "OTP_WRONG");
  const failed = await lastLog({ action: "LOGIN_FAILED" });
  assert.equal(failed.summary, `Login failed for af***${DOMAIN} (OTP_WRONG)`);
  assert.equal(failed.userId, null);
  // Koi bhi log mein asli OTP / wrong code nahi
  const [hits] = await sequelize.query(`SELECT COUNT(*)::int AS n FROM audit_logs WHERE (summary LIKE :c OR old_values::text LIKE :c OR new_values::text LIKE :c) AND created_at > NOW() - INTERVAL '5 minutes'`, { replacements: { c: `%${code}%` } });
  assert.equal(hits[0].n, 0);

  // Logout (alag session se, taaki baaki tests ka cookie chalta rahe)
  const out = await createUserWithRole(`alogout${DOMAIN}`, "CUSTOMER", shopA.id, { name: "Audit Logout" });
  const extra = await srv.login(`alogout${DOMAIN}`);
  assert.equal((await api("/auth/logout", { method: "POST", cookie: extra.cookie })).status, 200);
  const logout = await lastLog({ userId: out.id, action: "LOGOUT" });
  assert.equal(logout.summary, "Audit Logout logged out");
  assert.equal((await api("/auth/logout", { method: "POST" })).status, 200); // bina login: koi log nahi, galti nahi
});

test("CREATE / UPDATE (purana + naya, sirf badle field) / DELETE; shop + user sahi; sensitive nahi", async () => {
  let res = await u.a.post("/products", { name: "Test Audit DAP", categoryId: ids.cat, variants: [{ packSize: 50, sellingPrice: 1350 }] });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  ids.product = res.data.product.id;
  ids.variant = res.data.product.variants[0].id;
  const created = await lastLog({ entity: "Product", recordId: String(ids.product), operation: "create" });
  assert.deepEqual([created.action, created.module, created.userId, created.userName, created.role, created.shopId], ["CREATE", "products", ids.a, "Audit Admin A", "SHOP_ADMIN", shopA.id]);
  assert.equal(created.newValues.name, "Test Audit DAP");
  assert.equal(created.path, "/api/products");

  res = await u.a.patch(`/products/${ids.product}`, { name: "Test Audit DAP Gold" });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const updated = await lastLog({ entity: "Product", recordId: String(ids.product), operation: "update" });
  assert.equal(updated.action, "UPDATE");
  assert.ok(updated.changedFields.includes("name"));
  assert.equal(updated.oldValues.name, "Test Audit DAP");
  assert.equal(updated.newValues.name, "Test Audit DAP Gold");
  assert.ok(!("sellingPrice" in updated.newValues)); // jo nahi badla wo nahi

  // Kharcha: banana + mitana (soft delete -> DELETE log purane value ke saath)
  res = await u.a.post("/reports/expenses", { category: "RENT", amount: 1500, description: "=HYPERLINK(\"http://x\")" });
  ids.expense = res.data.expense.id;
  assert.equal((await u.a.del(`/reports/expenses/${ids.expense}`)).status, 200);
  const del = await lastLog({ entity: "Expense", recordId: String(ids.expense), action: "DELETE" });
  assert.equal(Number(del.oldValues.amount), 1500);
});

test("ORDER (status purana -> naya), PAYMENT (reference masked), STOCK; galat kaam (rollback) ka log nahi", async () => {
  await u.a.post(`/inventory/stock/${ids.variant}/movements`, { type: "add", reason: "purchase", quantity: 20 });
  const stock = await lastLog({ action: "STOCK", entity: "StockMovement" });
  assert.deepEqual([stock.module, stock.shopId, stock.userId], ["inventory", shopA.id, ids.a]);
  assert.match(stock.summary, /Stock add 20 \(purchase\)/);

  await u.c.post("/cart/items", { variantId: ids.variant, quantity: 2 });
  let res = await u.c.post("/orders", { requestId: rid(), fulfillment: "pickup", billingAddress: { name: "Audit Customer", phone: "9800000501", address: "Gangapur", city: "Nashik", state: "Maharashtra", pincode: "422013" } });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  ids.order = res.data.order.id;
  const placed = await lastLog({ action: "ORDER", entity: "Order", recordId: String(ids.order), operation: "create" });
  assert.deepEqual([placed.userId, placed.role, placed.shopId], [ids.c, "CUSTOMER", shopA.id]);
  assert.equal((await u.a.post(`/orders/${ids.order}/status`, { status: "CONFIRMED" })).status, 200);
  const status = await lastLog({ action: "ORDER", entity: "Order", recordId: String(ids.order), operation: "update" });
  assert.deepEqual([status.oldValues.status, status.newValues.status, status.userId], ["PENDING", "CONFIRMED", ids.a]);
  assert.match(status.summary, /status PENDING -> CONFIRMED/);

  res = await u.a.post("/payments", { orderId: ids.order, method: "UPI", amount: 500, transactionId: "UPIAUDIT98765" });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  const pay = await lastLog({ action: "PAYMENT", entity: "Payment", recordId: String(res.data.payment.id) });
  assert.equal(pay.newValues.transactionId, "****8765");
  const [leak] = await sequelize.query(`SELECT COUNT(*)::int AS n FROM audit_logs WHERE summary LIKE '%UPIAUDIT98765%' OR new_values::text LIKE '%UPIAUDIT98765%' OR old_values::text LIKE '%UPIAUDIT98765%'`);
  assert.equal(leak[0].n, 0);

  // Galat (zyada) payment: kaam wapas -> log bhi nahi
  const before = await AuditLog.count({ where: { action: "PAYMENT" } });
  assert.equal((await u.a.post("/payments", { orderId: ids.order, method: "CASH", amount: 999999 })).status, 409);
  assert.equal(await AuditLog.count({ where: { action: "PAYMENT" } }), before);
});

test("logs badal / mit nahi sakte: koi API nahi, model aur DB (trigger) dono rokte", async () => {
  const log = await lastLog({ shopId: shopA.id });
  assert.equal((await u.s.put(`/audit/${log.id}`, { summary: "x" })).status, 404);
  assert.equal((await u.s.del(`/audit/${log.id}`)).status, 404);
  assert.equal((await u.s.post("/audit", { action: "LOGIN" })).status, 404);
  await assert.rejects(log.update({ summary: "hacked" }), /cannot be changed/);
  await assert.rejects(log.destroy(), /cannot be changed/);
  await assert.rejects(sequelize.query(`UPDATE audit_logs SET summary = 'hacked' WHERE id = ${log.id}`), /append-only/);
  await assert.rejects(sequelize.query(`DELETE FROM audit_logs WHERE id = ${log.id}`), /append-only/);
  await log.reload();
  assert.notEqual(log.summary, "hacked");
});

test("pahunch: shop admin sirf apni shop; doosri shop / customer nahi; super admin sab + shop filter", async () => {
  assert.equal((await u.c.get("/audit")).status, 403);
  assert.equal((await api("/audit")).status, 401);
  let res = await u.a.get("/audit?limit=100");
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.ok(res.data.logs.length > 0 && res.data.logs.every((l) => l.shopId === shopA.id));
  res = await u.b.get("/audit?limit=100");
  assert.ok(res.data.logs.every((l) => l.shopId === shopB.id));
  const aLog = await lastLog({ shopId: shopA.id, entity: "Product" });
  assert.equal((await u.b.get(`/audit/${aLog.id}`)).status, 404);
  assert.equal((await u.b.get(`/audit?shopId=${shopA.id}`)).data.code, "AUDIT_SHOP_FORBIDDEN");
  res = await u.s.get(`/audit?shopId=${shopA.id}&limit=100`);
  assert.ok(res.data.logs.every((l) => l.shopId === shopA.id));
  assert.equal(res.data.pagination.total, await AuditLog.count({ where: { shopId: shopA.id } }));
  res = await u.s.get(`/audit/${aLog.id}`);
  assert.deepEqual([res.data.log.oldValues?.name ?? null, res.data.log.newValues.name], [aLog.oldValues?.name ?? null, aLog.newValues.name]);
  assert.ok(res.data.log.userAgent !== undefined);
});

test("filters + pages: action, module, khoj, tareekh; galat filter 400", async () => {
  let res = await u.a.get("/audit?action=ORDER");
  assert.ok(res.data.logs.length >= 2 && res.data.logs.every((l) => l.action === "ORDER"));
  res = await u.a.get("/audit?module=inventory");
  assert.ok(res.data.logs.every((l) => l.module === "inventory"));
  res = await u.a.get(`/audit?search=${encodeURIComponent("DAP Gold")}`);
  assert.ok(res.data.logs.some((l) => l.entity === "Product"));
  res = await u.a.get(`/audit?entity=Order&recordId=${ids.order}`);
  assert.ok(res.data.logs.every((l) => l.entity === "Order" && l.recordId === String(ids.order)));
  res = await u.a.get("/audit?from=2020-01-01&to=2020-01-31");
  assert.equal(res.data.logs.length, 0);
  res = await u.a.get("/audit?limit=2&page=1");
  assert.deepEqual([res.data.logs.length, res.data.pagination.limit], [2, 2]);
  const page2 = await u.a.get("/audit?limit=2&page=2");
  assert.notEqual(page2.data.logs[0].id, res.data.logs[0].id);
  assert.equal((await u.a.get("/audit?action=HACK")).data.errors.action, "ACTION_INVALID");
  assert.equal((await u.a.get("/audit?module=x")).data.errors.module, "MODULE_INVALID");
});

test("export: CSV (formula se bachav, sirf apni shop) + PDF", async () => {
  let res = await fetch(`${srv.base}/audit/export?format=csv`, { headers: { cookie: u.a.cookie } });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /text\/csv/);
  const bytes = Buffer.from(await res.arrayBuffer());
  assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]); // BOM: Excel mein Hindi theek
  const csv = bytes.subarray(3).toString("utf8");
  assert.match(csv, /^Time,User,Role,Shop,Action,Module,Record,Details,IP/);
  assert.ok(csv.includes("Audit Admin A"));
  assert.ok(!csv.includes("Audit Admin B"));
  res = await fetch(`${srv.base}/audit/export?format=pdf&action=ORDER`, { headers: { cookie: u.a.cookie } });
  assert.equal(res.status, 200);
  assert.equal(Buffer.from(await res.arrayBuffer()).subarray(0, 4).toString(), "%PDF");
  assert.equal((await fetch(`${srv.base}/audit/export?format=xml`, { headers: { cookie: u.a.cookie } })).status, 400);
  assert.equal((await fetch(`${srv.base}/audit/export`, { headers: { cookie: u.c.cookie } })).status, 403);
  // Formula: summary "Expense =HYPERLINK..." text ke beech mein (shuru nahi) - phir bhi koi cell "=" se shuru nahi
  assert.ok(!csv.split(/\r\n/).some((line) => line.split(",").some((cell) => /^"?=/.test(cell))));
});
