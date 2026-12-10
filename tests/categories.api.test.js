// Category Management (/api/categories) - asli server + asli database.
// Test categories ke naam "Test ..." se shuru (cleanup unhe pehchanta hai).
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
let a; // SHOP_ADMIN (shop A)
const ids = {};

before(async () => {
  await cleanup();
  srv = await startServer(5090, { STORAGE_DRIVER: "local", CATEGORY_MAX_DEPTH: "3" });
  ({ api, login } = srv);
  shopA = await Shop.create({ name: "Test Shop Cat A", slug: "test-shop-cat-a" });
  shopB = await Shop.create({ name: "Test Shop Cat B", slug: "test-shop-cat-b" });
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

function as(cookie) {
  return {
    get: (path) => api(path, { cookie }),
    post: (path, body) => api(path, { method: "POST", cookie, body }),
    patch: (path, body) => api(path, { method: "PATCH", cookie, body }),
    del: (path) => api(path, { method: "DELETE", cookie }),
    cookie,
  };
}

const create = async (who, body) => {
  const res = await who.post("/categories", body);
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return res.data.category;
};

test("pahunch: bina login 401; customer/delivery 403; public ped bina login", async () => {
  assert.equal((await api("/categories")).status, 401);
  const cust = as((await login(`cust${DOMAIN}`)).cookie);
  assert.equal((await cust.get("/categories")).status, 403);
  await createUserWithRole(`dp${DOMAIN}`, "DELIVERY_PARTNER", shopA.id);
  const dp = as((await login(`dp${DOMAIN}`)).cookie);
  assert.equal((await dp.post("/categories", { name: "Test X" })).status, 403);
  const pub = await api("/categories/public?shopId=none");
  assert.equal(pub.status, 200);
  assert.ok(Array.isArray(pub.data.categories));
});

test("global categories: validation, nesting (3 level), naam dohraav, path", async () => {
  let res = await s.post("/categories", { description: "x".repeat(501), sortOrder: -1, status: "pink", parentId: "abc" });
  assert.equal(res.status, 400);
  assert.deepEqual(res.data.errors, {
    name: "CATEGORY_NAME_REQUIRED",
    description: "DESCRIPTION_TOO_LONG",
    parentId: "PARENT_INVALID",
    sortOrder: "SORT_ORDER_INVALID",
    status: "STATUS_INVALID",
  });

  const beej = await create(s, { name: "Test Beej", description: "Sab tarah ke beej", sortOrder: 1 });
  assert.equal(beej.isGlobal, true);
  assert.equal(beej.slug, "test-beej");
  assert.equal(beej.depth, 1);
  const sabzi = await create(s, { name: "Test Sabzi Beej", parentId: beej.id });
  const tamatar = await create(s, { name: "Test Tamatar", parentId: sabzi.id });
  assert.deepEqual(tamatar.path, ["Test Beej", "Test Sabzi Beej", "Test Tamatar"]);
  assert.equal(tamatar.depth, 3);
  Object.assign(ids, { beej: beej.id, sabzi: sabzi.id, tamatar: tamatar.id });

  res = await s.post("/categories", { name: "Test Chautha Level", parentId: tamatar.id });
  assert.equal(res.data.code, "CATEGORY_MAX_DEPTH");
  assert.equal(res.data.params.max, 3);

  res = await s.post("/categories", { name: "test sabzi BEEJ", parentId: beej.id });
  assert.equal(res.status, 409);
  assert.equal(res.data.code, "CATEGORY_EXISTS");
  // Alag parent mein same naam chalega
  await create(s, { name: "Test Sabzi Beej" });

  res = await s.post("/categories", { name: "Test Anath", parentId: 99999999 });
  assert.equal(res.data.code, "PARENT_NOT_FOUND");

  res = await s.get(`/categories/${beej.id}`);
  assert.equal(res.data.category.children.length, 1);
  assert.equal(res.data.category.childCount, 1);
  assert.equal(res.data.category.canEdit, true);
});

test("shop categories: shop admin global padhe + apni badle; doosri shop ki dikhe bhi nahi", async () => {
  // Platform admin ne shop B ke liye
  const bOnly = await create(s, { name: "Test B Ki Category", shopId: shopB.id });
  assert.equal(bOnly.shopId, shopB.id);
  ids.bOnly = bOnly.id;

  // Shop admin: global ke andar apni subcategory (shopId bheja to bhi apni shop)
  const desi = await create(a, { name: "Test Desi Beej", parentId: ids.beej, shopId: shopB.id });
  assert.equal(desi.shopId, shopA.id);
  assert.equal(desi.isGlobal, false);
  assert.deepEqual(desi.path, ["Test Beej", "Test Desi Beej"]);
  ids.desi = desi.id;

  let res = await a.get("/categories?search=test&limit=100");
  const seen = res.data.categories.map((c) => c.id);
  assert.ok(seen.includes(ids.beej) && seen.includes(ids.desi));
  assert.ok(!seen.includes(ids.bOnly), "shop B ki category shop A ko nahi");
  assert.equal(res.data.categories.find((c) => c.id === ids.beej).canEdit, false);

  assert.equal((await a.get(`/categories/${ids.bOnly}`)).status, 404);
  res = await a.post("/categories", { name: "Test Chori", parentId: ids.bOnly });
  assert.equal(res.data.code, "PARENT_NOT_FOUND");

  res = await a.patch(`/categories/${ids.beej}`, { name: "Test Hack" });
  assert.equal(res.status, 403);
  assert.equal(res.data.code, "CATEGORY_READ_ONLY");
  assert.equal((await a.del(`/categories/${ids.beej}`)).data.code, "CATEGORY_READ_ONLY");
  assert.equal((await a.patch(`/categories/${ids.beej}/status`, { status: "inactive" })).status, 403);

  // Global sibling jaisa naam nahi (customer ko do "Sabzi Beej" dikhte)
  res = await a.post("/categories", { name: "Test Sabzi Beej", parentId: ids.beej });
  assert.equal(res.data.code, "CATEGORY_EXISTS");

  // Parent picker ka ped: global + apni
  res = await a.get("/categories/tree");
  const beejNode = res.data.tree.find((n) => n.id === ids.beej);
  assert.ok(beejNode.children.some((c) => c.id === ids.desi));
  assert.ok(!JSON.stringify(res.data.tree).includes(`"id":${ids.bOnly},`));
});

test("update: rename, move, gol chakkar nahi, level seema, global shop ke andar nahi", async () => {
  let res = await s.patch(`/categories/${ids.sabzi}`, { name: "Test Sabzi Ke Beej", description: "" });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.category.slug, "test-sabzi-ke-beej");
  assert.equal(res.data.category.description, null);

  assert.equal((await s.patch(`/categories/${ids.beej}`, { parentId: ids.tamatar })).data.code, "CATEGORY_CYCLE");
  assert.equal((await s.patch(`/categories/${ids.beej}`, { parentId: ids.beej })).data.code, "CATEGORY_CYCLE");

  // Global category shop ki category ke andar nahi ja sakti
  res = await s.patch(`/categories/${ids.sabzi}`, { parentId: ids.desi });
  assert.equal(res.data.code, "PARENT_INVALID");

  const khad = await create(s, { name: "Test Khad" });
  res = await s.patch(`/categories/${ids.sabzi}`, { parentId: khad.id });
  assert.equal(res.status, 200);
  assert.deepEqual(res.data.category.path, ["Test Khad", "Test Sabzi Ke Beej"]);
  const deep = await create(s, { name: "Test Gehra", parentId: ids.sabzi }); // khad > sabzi > gehra = 3 level
  res = await s.patch(`/categories/${khad.id}`, { parentId: ids.beej }); // khad(3 level) beej ke andar = 4
  assert.equal(res.data.code, "CATEGORY_MAX_DEPTH");
  ids.khad = khad.id;
  ids.deep = deep.id;

  // Shop admin apni category global ke andar le ja sakta hai / root bana sakta hai
  res = await a.patch(`/categories/${ids.desi}`, { parentId: null, sortOrder: 5 });
  assert.equal(res.status, 200);
  assert.equal(res.data.category.depth, 1);
  assert.equal((await a.patch(`/categories/${ids.desi}`, {})).data.code, "UPDATE_EMPTY");
});

test("list filters: scope, parent, status, search, pagination", async () => {
  let res = await s.get("/categories?scope=global&search=test&limit=100");
  assert.ok(res.data.categories.every((c) => c.isGlobal));
  res = await s.get(`/categories?scope=shop&shopId=${shopB.id}`);
  assert.deepEqual(res.data.categories.map((c) => c.id), [ids.bOnly]);
  res = await a.get("/categories?scope=shop");
  assert.ok(res.data.categories.every((c) => c.shopId === shopA.id));

  res = await s.get(`/categories?parentId=${ids.khad}`);
  assert.deepEqual(res.data.categories.map((c) => c.id), [ids.sabzi]);
  res = await s.get("/categories?parentId=root&search=test%20beej");
  assert.ok(res.data.categories.every((c) => c.parentId === null));

  res = await s.get("/categories?search=test&limit=2&page=1");
  assert.equal(res.data.categories.length, 2);
  assert.ok(res.data.pagination.total >= 6);

  assert.equal((await s.get("/categories?scope=pink")).data.code, "SCOPE_INVALID");
  assert.equal((await s.get("/categories?parentId=-1")).data.code, "PARENT_INVALID");
});

test("band category: customers ko wo aur uske andar ki sab chhupi; shop ki sirf usi shop ko", async () => {
  let pub = await api(`/categories/public?shopId=${shopA.id}`);
  const find = (list, id) => list.some((n) => n.id === id || find(n.children, id));
  assert.ok(find(pub.data.categories, ids.desi), "shop A ko apni");
  assert.ok(find(pub.data.categories, ids.tamatar));
  pub = await api(`/categories/public?shopId=${shopB.id}`);
  assert.ok(!find(pub.data.categories, ids.desi), "shop B ko shop A ki nahi");

  let res = await s.patch(`/categories/${ids.khad}/status`, { status: "inactive" });
  assert.equal(res.data.category.status, "inactive");
  pub = await api("/categories/public?shopId=none");
  assert.ok(!find(pub.data.categories, ids.khad));
  assert.ok(!find(pub.data.categories, ids.sabzi), "band parent ke bachche bhi chhupe");
  assert.ok(!find(pub.data.categories, ids.tamatar));
  res = await s.get(`/categories?status=inactive&search=test`);
  assert.deepEqual(res.data.categories.map((c) => c.id), [ids.khad]);
  await s.patch(`/categories/${ids.khad}/status`, { status: "active" });
});

test("image upload/hatana, aur delete ke niyam", async () => {
  const upload = async (cookie, id, buffer = PNG) => {
    const form = new FormData();
    form.append("image", new Blob([buffer]), "c.png");
    const r = await fetch(`${srv.base}/categories/${id}/image`, { method: "POST", headers: { cookie }, body: form });
    return { status: r.status, data: await r.json() };
  };
  let res = await upload(a.cookie, ids.desi);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const url = res.data.category.imageUrl;
  assert.equal((await fetch(url)).status, 200);
  assert.equal((await upload(a.cookie, ids.beej)).data.code, "CATEGORY_READ_ONLY", "global ki image shop admin nahi");
  res = await a.del(`/categories/${ids.desi}/image`);
  assert.equal(res.data.category.imageUrl, null);
  assert.equal((await fetch(url)).status, 404);

  res = await s.del(`/categories/${ids.khad}`);
  assert.equal(res.status, 409);
  assert.equal(res.data.code, "CATEGORY_HAS_CHILDREN");
  assert.equal(res.data.params.count, 1);

  // Global ke andar shop ki subcategory ho to global bhi delete nahi
  const g = await create(s, { name: "Test Global Parent" });
  await create(a, { name: "Test Shop Child", parentId: g.id });
  assert.equal((await s.del(`/categories/${g.id}`)).data.code, "CATEGORY_HAS_CHILDREN");

  const leafImg = await upload(s.cookie, ids.deep);
  res = await s.del(`/categories/${ids.deep}`);
  assert.equal(res.status, 200);
  assert.equal((await s.get(`/categories/${ids.deep}`)).status, 404);
  assert.equal((await fetch(leafImg.data.category.imageUrl)).status, 404, "delete par image bhi hati");
});
