// Shop admin ki "shuru kaise karein" guide (/api/dashboard/setup): asli ginti se steps ho gaye / baaki, agla step.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { DOMAIN, cleanup, startServer, sequelize, Shop, Category, createUserWithRole } from "./helpers.js";

let srv;
let api;
let login;
let shop;
const u = {};
const as = (cookie) => ({ get: (p) => api(p, { cookie }), post: (p, body) => api(p, { method: "POST", cookie, body }) });

before(async () => {
  await cleanup();
  srv = await startServer(5057);
  ({ api, login } = srv);
  shop = await Shop.create({ name: "Test Shop Setup", slug: "test-shop-setup" }); // phone / pata abhi nahi
  await Category.create({ name: "Test Setup Cat", slug: "test-setup-cat" }); // global category
  await createUserWithRole(`setupadmin${DOMAIN}`, "SHOP_ADMIN", shop.id);
  await createUserWithRole(`setupcust${DOMAIN}`, "CUSTOMER", shop.id);
  await createUserWithRole(`setupsuper${DOMAIN}`, "SUPER_ADMIN");
  for (const [k, e] of [["a", "setupadmin"], ["c", "setupcust"], ["s", "setupsuper"]]) u[k] = as((await login(`${e}${DOMAIN}`)).cookie);
});

after(async () => {
  srv?.stop();
  await cleanup();
  await sequelize.close();
});

const guide = async () => {
  const res = await u.a.get("/dashboard/setup");
  assert.equal(res.status, 200, JSON.stringify(res.data));
  return res.data.guide;
};
const step = (g, key) => g.steps.find((s) => s.key === key);

test("shuru: kram se 8 steps, shop ki jaankari adhoori -> pehla agla step; customer / super admin ko guide nahi", async () => {
  const g = await guide();
  assert.deepEqual(g.steps.map((s) => s.key), ["shopProfile", "categories", "brands", "products", "suppliers", "stock", "deliveryPartners", "firstOrder"]);
  assert.deepEqual(g.steps.map((s) => s.number), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(step(g, "shopProfile").done, false);
  assert.equal(step(g, "categories").done, true); // global category hai
  assert.equal(step(g, "products").done, false);
  assert.equal(g.next, "shopProfile");
  assert.equal(g.total, 6); // zaroori: shop, categories, products, supplier, stock, pehla order
  assert.equal(g.complete, false);
  assert.equal((await u.c.get("/dashboard/setup")).data.code, "SHOP_ONLY");
  assert.equal((await u.s.get("/dashboard/setup")).data.code, "SHOP_ONLY");
  assert.equal((await api("/dashboard/setup")).status, 401);
});

test("kaam karte hi steps 'ho gaya': shop ki jaankari, supplier; agla step aage badhta hai", async () => {
  await shop.update({ phone: "+919822011800", address: "Plot 9, Market Yard", pincode: "411037" });
  let g = await guide();
  assert.equal(step(g, "shopProfile").done, true);
  assert.equal(g.next, "products");

  const res = await u.a.post("/suppliers", { name: "Test Setup Supplier", phone: "9822011801" });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  g = await guide();
  assert.deepEqual([step(g, "suppliers").done, step(g, "suppliers").count], [true, 1]);
  assert.equal(g.done, 3); // shop + categories + supplier
});
