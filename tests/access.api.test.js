// User & Role Management (/api/access) - asli server + asli database.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { DOMAIN, cleanup, startServer, sequelize, Shop, User, OtpCode, createUserWithRole } from "./helpers.js";

let srv;
let api;
let login;
let shop1;
let shop2;
let superCookie;

before(async () => {
  await cleanup();
  shop1 = await Shop.create({ name: "Test Shop 1", slug: "test-shop-1" });
  shop2 = await Shop.create({ name: "Test Shop 2", slug: "test-shop-2" });
  srv = await startServer(5098);
  ({ api, login } = srv);
  await createUserWithRole(`super${DOMAIN}`, "SUPER_ADMIN");
  superCookie = (await login(`super${DOMAIN}`)).cookie;
});

after(async () => {
  srv?.stop();
  await cleanup();
  await sequelize.close();
});

const as = (cookie) => ({
  get: (path) => api(path, { cookie }),
  post: (path, body) => api(path, { method: "POST", cookie, body }),
  patch: (path, body) => api(path, { method: "PATCH", cookie, body }),
  put: (path, body) => api(path, { method: "PUT", cookie, body }),
  del: (path) => api(path, { method: "DELETE", cookie }),
});

// ---------------- Pahunch (authentication / authorization) ----------------

test("bina login 401; CUSTOMER ko users/roles/permissions par 403", async () => {
  assert.equal((await api("/access/users")).status, 401);

  const { cookie } = await login(`cust403${DOMAIN}`);
  const c = as(cookie);
  for (const path of ["/access/users", "/access/roles", "/access/permissions", "/access/users/options"]) {
    const res = await c.get(path);
    assert.equal(res.status, 403, path);
    assert.equal(res.data.code, "PERMISSION_DENIED");
  }
});

// ---------------- Users ----------------

test("SUPER_ADMIN: user banana - validation, shop zaroori, email/mobile dohraav", async () => {
  const s = as(superCookie);

  let res = await s.post("/access/users", { name: "A", email: "galat", phone: "abc", roleKey: "" });
  assert.equal(res.status, 400);
  assert.deepEqual(res.data.errors, {
    name: "NAME_INVALID",
    email: "EMAIL_INVALID",
    phone: "PHONE_INVALID",
    roleKey: "ROLE_REQUIRED",
  });

  res = await s.post("/access/users", { name: "Shop Admin", email: `sa${DOMAIN}`, roleKey: "SHOP_ADMIN" });
  assert.equal(res.data.code, "SHOP_REQUIRED");

  res = await s.post("/access/users", { name: "Shop Admin", email: `sa${DOMAIN}`, roleKey: "SHOP_ADMIN", shopId: 999999 });
  assert.equal(res.data.code, "SHOP_NOT_FOUND");

  res = await s.post("/access/users", { name: "Koi", email: `x${DOMAIN}`, roleKey: "NAHI_HAI" });
  assert.equal(res.data.code, "ROLE_NOT_FOUND");

  res = await s.post("/access/users", {
    name: "Ramesh Admin",
    email: `SA1${DOMAIN}`,
    phone: "+91 98220 45190",
    roleKey: "shop_admin",
    shopId: shop1.id,
  });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  assert.equal(res.data.user.email, `sa1${DOMAIN}`);
  assert.equal(res.data.user.phone, "+919822045190");
  assert.equal(res.data.user.shop.name, "Test Shop 1");
  assert.equal(res.data.user.role.key, "SHOP_ADMIN");
  assert.ok(res.data.user.permissions.includes("user.manage"));

  res = await s.post("/access/users", { name: "Dobara", email: `sa1${DOMAIN}`, roleKey: "CUSTOMER" });
  assert.equal(res.status, 409);
  assert.equal(res.data.code, "EMAIL_TAKEN");

  res = await s.post("/access/users", { name: "Dobara", email: `other${DOMAIN}`, phone: "9822045190", roleKey: "CUSTOMER" });
  assert.equal(res.data.code, "PHONE_TAKEN");

  // SUPER_ADMIN role ko shop nahi milti
  res = await s.post("/access/users", { name: "Doosra Super", email: `super2${DOMAIN}`, roleKey: "SUPER_ADMIN", shopId: shop1.id });
  assert.equal(res.status, 201);
  assert.equal(res.data.user.shopId, null);
});

test("users list: search, role/status/shop filter, pagination", async () => {
  const s = as(superCookie);
  for (let i = 1; i <= 3; i++) {
    await createUserWithRole(`listdp${i}${DOMAIN}`, "DELIVERY_PARTNER", shop2.id, { name: `Listwala ${i}` });
  }

  let res = await s.get("/access/users?search=listwala&limit=2&page=1");
  assert.equal(res.status, 200);
  assert.equal(res.data.users.length, 2);
  assert.deepEqual(res.data.pagination, { page: 1, limit: 2, total: 3, pages: 2 });

  res = await s.get("/access/users?search=listwala&limit=2&page=2");
  assert.equal(res.data.users.length, 1);

  res = await s.get(`/access/users?roleKey=DELIVERY_PARTNER&shopId=${shop2.id}`);
  assert.ok(res.data.users.length >= 3);
  assert.ok(res.data.users.every((u) => u.role.key === "DELIVERY_PARTNER" && u.shopId === shop2.id));

  res = await s.get("/access/users?status=pink");
  assert.equal(res.data.code, "STATUS_INVALID");

  // % search mein wildcard nahi banta
  res = await s.get("/access/users?search=%25");
  assert.equal(res.status, 200);
  assert.equal(res.data.users.length, 0);
});

test("user dekhna/badalna: galat id 400, anjaan 404, naam/mobile/role badle", async () => {
  const s = as(superCookie);
  assert.equal((await s.get("/access/users/abc")).data.code, "INVALID_ID");
  assert.equal((await s.get("/access/users/99999999")).data.code, "USER_NOT_FOUND");

  const u = await createUserWithRole(`edit${DOMAIN}`, "CUSTOMER", null, { name: "Purana Naam" });
  let res = await s.get(`/access/users/${u.id}`);
  assert.equal(res.status, 200);
  assert.deepEqual(res.data.user.permissions, ["cart.manage", "complaint.create", "invoice.view", "khata.view", "order.create", "order.view", "payment.view", "review.create"]);

  res = await s.patch(`/access/users/${u.id}`, {});
  assert.equal(res.data.code, "UPDATE_EMPTY");

  res = await s.patch(`/access/users/${u.id}`, { name: "Naya Naam", phone: "98765 43210" });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.user.name, "Naya Naam");
  assert.equal(res.data.user.phone, "+919876543210");

  res = await s.patch(`/access/users/${u.id}`, { phone: "12345" });
  assert.equal(res.data.code, "PHONE_INVALID");

  // CUSTOMER -> DELIVERY_PARTNER: shop zaroori
  res = await s.patch(`/access/users/${u.id}`, { roleKey: "DELIVERY_PARTNER" });
  assert.equal(res.data.code, "SHOP_REQUIRED");
  res = await s.patch(`/access/users/${u.id}`, { roleKey: "DELIVERY_PARTNER", shopId: shop2.id });
  assert.equal(res.status, 200);
  assert.equal(res.data.user.role.key, "DELIVERY_PARTNER");
  assert.equal(res.data.user.shopId, shop2.id);

  // Mobile hatana
  res = await s.patch(`/access/users/${u.id}`, { phone: "" });
  assert.equal(res.data.user.phone, null);

  // Apna role khud nahi badal sakta
  const me = await User.findOne({ where: { email: `super${DOMAIN}` } });
  res = await s.patch(`/access/users/${me.id}`, { roleKey: "CUSTOMER" });
  assert.equal(res.data.code, "SELF_ROLE_CHANGE");
  res = await s.patch(`/access/users/${me.id}/status`, { status: "blocked" });
  assert.equal(res.data.code, "SELF_STATUS_CHANGE");
});

test("SHOP_ADMIN: sirf apni shop - list, view, create, update, block", async () => {
  await createUserWithRole(`dp-other${DOMAIN}`, "DELIVERY_PARTNER", shop2.id);
  await createUserWithRole(`shopadmin${DOMAIN}`, "SHOP_ADMIN", shop1.id);
  const { cookie } = await login(`shopadmin${DOMAIN}`);
  const a = as(cookie);

  // shop 2 maangi (query + header), phir bhi sirf shop 1
  const list = await api(`/access/users?shopId=${shop2.id}`, { cookie, headers: { "x-shop-id": String(shop2.id) } });
  assert.equal(list.status, 200);
  assert.ok(list.data.users.length > 0);
  assert.ok(list.data.users.every((u) => u.shopId === shop1.id));

  // Form options: apni shop, aur sirf wahi roles jinki permissions iske paas hain
  const opts = await a.get("/access/users/options");
  assert.deepEqual(opts.data.shops.map((s) => s.id), [shop1.id]);
  const roleKeys = opts.data.roles.map((r) => r.key);
  assert.ok(roleKeys.includes("DELIVERY_PARTNER"));
  assert.ok(!roleKeys.includes("SUPER_ADMIN"));
  assert.ok(!roleKeys.includes("CUSTOMER"), "CUSTOMER ke paas order.create hai jo shop admin ke paas nahi");

  // Delivery partner: shopId 2 bheji -> fir bhi shop 1
  const dp = await a.post("/access/users", { name: "Suresh DP", email: `dp1${DOMAIN}`, roleKey: "DELIVERY_PARTNER", shopId: shop2.id });
  assert.equal(dp.status, 201, JSON.stringify(dp.data));
  assert.equal(dp.data.user.shopId, shop1.id);

  // Apne se bada role nahi
  const sup = await a.post("/access/users", { name: "Bada Admin", email: `x2${DOMAIN}`, roleKey: "SUPER_ADMIN" });
  assert.equal(sup.status, 403);
  assert.equal(sup.data.code, "ROLE_NOT_ALLOWED");
  const promote = await a.patch(`/access/users/${dp.data.user.id}`, { roleKey: "SUPER_ADMIN" });
  assert.equal(promote.data.code, "ROLE_NOT_ALLOWED");

  // Apni shop ka user badal sakta hai; shop nahi badal sakta
  const upd = await a.patch(`/access/users/${dp.data.user.id}`, { name: "Suresh Patil", shopId: shop2.id });
  assert.equal(upd.status, 200);
  assert.equal(upd.data.user.name, "Suresh Patil");
  assert.equal(upd.data.user.shopId, shop1.id);

  // Doosri shop ka user: dikhta bhi nahi (404)
  const other = await User.findOne({ where: { email: `dp-other${DOMAIN}` } });
  assert.equal((await a.get(`/access/users/${other.id}`)).status, 404);
  assert.equal((await a.patch(`/access/users/${other.id}`, { name: "Hack" })).status, 404);
  assert.equal((await a.patch(`/access/users/${other.id}/status`, { status: "blocked" })).status, 404);

  // Roles/permissions ki anumati nahi
  assert.equal((await a.get("/access/roles")).status, 403);
  assert.equal((await a.get("/access/permissions")).status, 403);
});

test("block karte hi session khatam + OTP band; dobara active karne par login", async () => {
  const s = as(superCookie);
  const victim = await login(`victim${DOMAIN}`);

  let res = await s.patch(`/access/users/${victim.user.id}/status`, { status: "pink" });
  assert.equal(res.data.code, "STATUS_INVALID");

  res = await s.patch(`/access/users/${victim.user.id}/status`, { status: "blocked" });
  assert.equal(res.status, 200);
  assert.equal(res.data.user.status, "blocked");

  assert.equal((await api("/auth/me", { cookie: victim.cookie })).status, 401);
  const otp = await api("/auth/otp/request", { method: "POST", body: { identifier: `victim${DOMAIN}` } });
  assert.equal(otp.status, 403);

  res = await s.patch(`/access/users/${victim.user.id}/status`, { status: "active" });
  assert.equal(res.data.user.status, "active");
  await OtpCode.destroy({ where: { identifier: `victim${DOMAIN}` } }); // OTP cooldown (60s) test mein na aaye
  await login(`victim${DOMAIN}`);
});

// ---------------- Roles ----------------

test("roles: banana, badalna, permissions dena, delete ke niyam", async () => {
  const s = as(superCookie);

  let res = await s.get("/access/roles");
  assert.equal(res.status, 200);
  const superRole = res.data.roles.find((r) => r.key === "SUPER_ADMIN");
  const customerRole = res.data.roles.find((r) => r.key === "CUSTOMER");
  assert.ok(superRole.userCount >= 1);

  res = await s.post("/access/roles", { key: "galat key", name: "X", scope: "pink" });
  assert.deepEqual(res.data.errors, { key: "ROLE_KEY_INVALID", name: "NAME_INVALID", scope: "SCOPE_INVALID" });

  res = await s.post("/access/roles", { key: "test_warehouse", name: "Test Warehouse", scope: "shop", permissions: ["order.view"] });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  const role = res.data.role;
  assert.equal(role.key, "TEST_WAREHOUSE");
  assert.deepEqual(role.permissions, ["order.view"]);
  assert.equal(role.isSystem, false);

  res = await s.post("/access/roles", { key: "TEST_WAREHOUSE", name: "Dobara", scope: "shop" });
  assert.equal(res.data.code, "ROLE_EXISTS");

  res = await s.patch(`/access/roles/${role.id}`, { name: "Godown Staff", description: "Maal sambhalne wale", scope: "self" });
  assert.equal(res.status, 200);
  assert.equal(res.data.role.name, "Godown Staff");
  assert.equal(res.data.role.scope, "self");
  await s.patch(`/access/roles/${role.id}`, { scope: "shop" });

  res = await s.put(`/access/roles/${role.id}/permissions`, { permissions: ["nahi.hai"] });
  assert.equal(res.data.code, "PERMISSION_UNKNOWN");

  // Permission badalte hi us role ke user ko turant asar (/me har request par DB se)
  await createUserWithRole(`worker${DOMAIN}`, "TEST_WAREHOUSE", shop1.id);
  const worker = await login(`worker${DOMAIN}`);
  assert.deepEqual(worker.user.permissions, ["order.view"]);
  res = await s.put(`/access/roles/${role.id}/permissions`, { permissions: ["order.view", "delivery.update"] });
  assert.deepEqual(res.data.role.permissions, ["delivery.update", "order.view"]);
  const me = await api("/auth/me", { cookie: worker.cookie });
  assert.deepEqual(me.data.user.permissions, ["delivery.update", "order.view"]);

  // Users wale role: scope nahi badlega, delete nahi hoga
  res = await s.patch(`/access/roles/${role.id}`, { scope: "self" });
  assert.equal(res.data.code, "ROLE_IN_USE");
  res = await s.del(`/access/roles/${role.id}`);
  assert.equal(res.status, 409);
  assert.equal(res.data.code, "ROLE_IN_USE");
  assert.equal(res.data.params.count, 1);

  // System roles
  assert.equal((await s.put(`/access/roles/${superRole.id}/permissions`, { permissions: [] })).data.code, "SUPER_ADMIN_LOCKED");
  assert.equal((await s.del(`/access/roles/${customerRole.id}`)).data.code, "ROLE_SYSTEM_LOCKED");
  assert.equal((await s.patch(`/access/roles/${customerRole.id}`, { scope: "shop" })).data.code, "ROLE_SYSTEM_LOCKED");

  // User hataya -> role delete
  await User.destroy({ where: { email: `worker${DOMAIN}` } });
  res = await s.del(`/access/roles/${role.id}`);
  assert.equal(res.status, 200);
  assert.equal((await s.get(`/access/roles/${role.id}`)).status, 404);
});

test("roles/permissions sirf platform badal sakta: shop role ko role.manage mile to bhi PLATFORM_ONLY", async () => {
  const s = as(superCookie);
  await s.post("/access/roles", { key: "TEST_SHOP_MANAGER", name: "Test Manager", scope: "shop", permissions: ["role.manage"] });
  await createUserWithRole(`manager${DOMAIN}`, "TEST_SHOP_MANAGER", shop1.id);
  const m = as((await login(`manager${DOMAIN}`)).cookie);

  assert.equal((await m.get("/access/roles")).status, 200, "dekh sakta hai");
  const res = await m.post("/access/roles", { key: "TEST_HACK", name: "Hack", scope: "platform" });
  assert.equal(res.status, 403);
  assert.equal(res.data.code, "PLATFORM_ONLY");
  assert.equal((await m.post("/access/permissions", { key: "test.hack" })).data.code, "PLATFORM_ONLY");
});

// ---------------- Permissions ----------------

test("permissions: banana (SUPER_ADMIN ko turant), badalna, delete ke niyam", async () => {
  const s = as(superCookie);

  let res = await s.post("/access/permissions", { key: "Galat Key" });
  assert.equal(res.data.code, "PERMISSION_KEY_INVALID");

  res = await s.post("/access/permissions", { key: "test.report.view", description: "Reports dekhna" });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  const perm = res.data.permission;
  assert.equal(perm.group, "test");
  assert.equal(perm.isSystem, false);
  assert.equal(perm.roleCount, 1);

  const me = await api("/auth/me", { cookie: superCookie });
  assert.ok(me.data.user.permissions.includes("test.report.view"), "SUPER_ADMIN ko nayi permission turant");

  res = await s.post("/access/permissions", { key: "test.report.view" });
  assert.equal(res.data.code, "PERMISSION_EXISTS");

  res = await s.patch(`/access/permissions/${perm.id}`, { description: "Saari reports", group: "reports" });
  assert.equal(res.data.permission.description, "Saari reports");
  assert.equal(res.data.permission.group, "reports");
  assert.equal(res.data.permission.key, "test.report.view", "key nahi badalti");

  res = await s.get("/access/permissions");
  const system = res.data.permissions.find((p) => p.key === "product.create");
  assert.equal(system.isSystem, true);
  assert.equal((await s.del(`/access/permissions/${system.id}`)).data.code, "PERMISSION_SYSTEM_LOCKED");

  res = await s.del(`/access/permissions/${perm.id}`);
  assert.equal(res.status, 200);
  const after = await api("/auth/me", { cookie: superCookie });
  assert.ok(!after.data.user.permissions.includes("test.report.view"));
  assert.equal((await s.del(`/access/permissions/${perm.id}`)).data.code, "PERMISSION_NOT_FOUND");
});
