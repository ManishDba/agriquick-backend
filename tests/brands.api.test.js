// Brand Management (/api/brands) - asli server + asli database.
// Test brands ke naam "Test ..." se shuru (cleanup unhe pehchanta hai).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { DOMAIN, cleanup, startServer, sequelize, Shop, createUserWithRole } from "./helpers.js";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64"
);

let srv;
let api;
let login;
let shopA;
let shopB;
let s; // SUPER_ADMIN
let a; // SHOP_ADMIN shop A
const ids = {};

const as = (cookie) => ({
  get: (path) => api(path, { cookie }),
  post: (path, body) => api(path, { method: "POST", cookie, body }),
  patch: (path, body) => api(path, { method: "PATCH", cookie, body }),
  del: (path) => api(path, { method: "DELETE", cookie }),
  cookie,
});

const create = async (who, body) => {
  const res = await who.post("/brands", body);
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return res.data.brand;
};

before(async () => {
  await cleanup();
  srv = await startServer(5089, { STORAGE_DRIVER: "local" });
  ({ api, login } = srv);
  shopA = await Shop.create({ name: "Test Shop Brand A", slug: "test-shop-brand-a" });
  shopB = await Shop.create({ name: "Test Shop Brand B", slug: "test-shop-brand-b" });
  await createUserWithRole(`super${DOMAIN}`, "SUPER_ADMIN");
  await createUserWithRole(`admin${DOMAIN}`, "SHOP_ADMIN", shopA.id);
  s = as((await login(`super${DOMAIN}`)).cookie);
  a = as((await login(`admin${DOMAIN}`)).cookie);
});

after(async () => {
  srv?.stop();
  await cleanup();
  await sequelize.close();
});

test("pahunch: bina login 401; customer 403; public list bina login", async () => {
  assert.equal((await api("/brands")).status, 401);
  const cust = as((await login(`cust${DOMAIN}`)).cookie);
  assert.equal((await cust.get("/brands")).status, 403);
  assert.equal((await cust.post("/brands", { name: "Test X" })).status, 403);
  const pub = await api("/brands/public?shopId=none");
  assert.equal(pub.status, 200);
  assert.ok(Array.isArray(pub.data.brands));
});

test("global brand: validation, banana, naam dohraav (chhote-bade akshar barabar)", async () => {
  let res = await s.post("/brands", { name: "", description: "x".repeat(501), status: "pink", shopId: "abc" });
  assert.equal(res.status, 400);
  assert.deepEqual(res.data.errors, {
    name: "BRAND_NAME_REQUIRED",
    description: "DESCRIPTION_TOO_LONG",
    status: "STATUS_INVALID",
    shopId: "SHOP_INVALID",
  });

  const iffco = await create(s, { name: "Test IFFCO", description: "Khad" });
  assert.equal(iffco.isGlobal, true);
  assert.equal(iffco.slug, "test-iffco");
  assert.equal(iffco.status, "active");
  ids.iffco = iffco.id;

  res = await s.post("/brands", { name: "  test iffco " });
  assert.equal(res.status, 409);
  assert.equal(res.data.code, "BRAND_EXISTS");

  res = await s.post("/brands", { name: "Test Koi", shopId: 99999999 });
  assert.equal(res.data.code, "SHOP_NOT_FOUND");
});

test("shop brands: shop admin global padhe + apne badle; doosri shop ka dikhe bhi nahi", async () => {
  const bOnly = await create(s, { name: "Test Shop B Brand", shopId: shopB.id });
  assert.equal(bOnly.shopId, shopB.id);
  ids.bOnly = bOnly.id;

  // shopId bheja to bhi apni shop
  const local = await create(a, { name: "Test Gaon Khad", shopId: shopB.id });
  assert.equal(local.shopId, shopA.id);
  assert.equal(local.isGlobal, false);
  ids.local = local.id;

  // Global jaisa naam nahi; doosri shop jaisa naam chalega (wo use dikhta nahi)
  assert.equal((await a.post("/brands", { name: "TEST IFFCO" })).data.code, "BRAND_EXISTS");
  await create(a, { name: "Test Shop B Brand" });
  // Global banate waqt kisi shop ke naam jaisa nahi
  assert.equal((await s.post("/brands", { name: "Test Gaon Khad" })).data.code, "BRAND_EXISTS");

  const res = await a.get("/brands?search=test&limit=100");
  const seen = res.data.brands.map((b) => b.id);
  assert.ok(seen.includes(ids.iffco) && seen.includes(ids.local));
  assert.ok(!seen.includes(ids.bOnly), "shop B ka brand shop A ko nahi");
  assert.equal(res.data.brands.find((b) => b.id === ids.iffco).canEdit, false);

  assert.equal((await a.get(`/brands/${ids.bOnly}`)).status, 404);
  assert.equal((await a.patch(`/brands/${ids.bOnly}`, { name: "Test Hack" })).status, 404);
  const ro = await a.patch(`/brands/${ids.iffco}`, { name: "Test Hack" });
  assert.equal(ro.status, 403);
  assert.equal(ro.data.code, "BRAND_READ_ONLY");
  assert.equal((await a.del(`/brands/${ids.iffco}`)).data.code, "BRAND_READ_ONLY");
  assert.equal((await a.patch(`/brands/${ids.iffco}/status`, { status: "inactive" })).status, 403);
});

test("update: naam/description/status; dohraav aur khaali update", async () => {
  let res = await a.patch(`/brands/${ids.local}`, { name: "Test Gaon Ki Khad", description: "" });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.brand.slug, "test-gaon-ki-khad");
  assert.equal(res.data.brand.description, null);
  // Apna hi naam (sirf case badla) chalega
  res = await a.patch(`/brands/${ids.local}`, { name: "TEST GAON KI KHAD" });
  assert.equal(res.status, 200);
  assert.equal((await a.patch(`/brands/${ids.local}`, { name: "Test IFFCO" })).data.code, "BRAND_EXISTS");
  assert.equal((await a.patch(`/brands/${ids.local}`, {})).data.code, "UPDATE_EMPTY");
  assert.equal((await a.get("/brands/abc")).data.code, "INVALID_ID");
});

test("list filters: scope, status, search, pagination; public sirf chalu", async () => {
  let res = await s.get("/brands?scope=global&search=test&limit=100");
  assert.ok(res.data.brands.every((b) => b.isGlobal));
  res = await s.get(`/brands?scope=shop&shopId=${shopB.id}`);
  assert.deepEqual(res.data.brands.map((b) => b.id), [ids.bOnly]);
  res = await a.get("/brands?scope=shop");
  assert.ok(res.data.brands.length >= 1 && res.data.brands.every((b) => b.shopId === shopA.id));
  res = await s.get("/brands?search=test&limit=2&page=1");
  assert.equal(res.data.brands.length, 2);
  assert.ok(res.data.pagination.total >= 4);
  assert.equal((await s.get("/brands?scope=pink")).data.code, "SCOPE_INVALID");

  res = await a.patch(`/brands/${ids.local}/status`, { status: "inactive" });
  assert.equal(res.data.brand.status, "inactive");
  res = await a.get("/brands?status=inactive&search=test");
  assert.deepEqual(res.data.brands.map((b) => b.id), [ids.local]);
  let pub = await api(`/brands/public?shopId=${shopA.id}`);
  assert.ok(!pub.data.brands.some((b) => b.id === ids.local), "band brand customers ko nahi");
  assert.ok(pub.data.brands.some((b) => b.id === ids.iffco));
  await a.patch(`/brands/${ids.local}/status`, { status: "active" });
  pub = await api(`/brands/public?shopId=${shopB.id}`);
  assert.ok(!pub.data.brands.some((b) => b.id === ids.local), "shop A ka brand shop B ke customers ko nahi");
});

test("logo upload/hatana aur delete", async () => {
  const upload = async (cookie, id, buffer = PNG) => {
    const form = new FormData();
    form.append("logo", new Blob([buffer]), "l.png");
    const r = await fetch(`${srv.base}/brands/${id}/logo`, { method: "POST", headers: { cookie }, body: form });
    return { status: r.status, data: await r.json() };
  };
  let res = await upload(a.cookie, ids.local);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const url = res.data.brand.logoUrl;
  assert.equal((await fetch(url)).status, 200);
  assert.equal((await upload(a.cookie, ids.iffco)).data.code, "BRAND_READ_ONLY");
  assert.equal((await upload(a.cookie, ids.local, Buffer.from("nahi"))).data.code, "FILE_TYPE_INVALID");

  res = await a.del(`/brands/${ids.local}`);
  assert.equal(res.status, 200);
  assert.equal((await a.get(`/brands/${ids.local}`)).status, 404);
  assert.equal((await fetch(url)).status, 404, "delete par logo bhi hata");
});
