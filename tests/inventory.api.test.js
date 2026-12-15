// Inventory & Stock (/api/inventory) - asli server + asli database.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { DOMAIN, cleanup, startServer, sequelize, Shop, Category, createUserWithRole } from "./helpers.js";
import { Product, ProductVariant } from "../src/modules/products/models/index.js";
import { reserveStock, releaseStock, applyStockMovement } from "../src/modules/inventory/index.js";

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
  put: (path, body) => api(path, { method: "PUT", cookie, body }),
});

const makeProduct = async (name, shopId, packs) => {
  const p = await Product.create({ name, slug: name.toLowerCase().replace(/\s+/g, "-"), categoryId: ids.cat, unit: "kg", shopId });
  const variants = [];
  for (const [i, pack] of packs.entries()) {
    variants.push(await ProductVariant.create({ productId: p.id, shopId, packSize: pack, sku: `${name.replace(/\W/g, "").toUpperCase()}-${pack}`, sellingPrice: 100, sortOrder: i }));
  }
  return { product: p, variants };
};

before(async () => {
  await cleanup();
  srv = await startServer(5086);
  ({ api, login } = srv);
  shopA = await Shop.create({ name: "Test Shop Inv A", slug: "test-shop-inv-a" });
  shopB = await Shop.create({ name: "Test Shop Inv B", slug: "test-shop-inv-b" });
  ids.cat = (await Category.create({ name: "Test Inv Cat", slug: "test-inv-cat" })).id;
  const urea = await makeProduct("Test Inv Urea", null, [45, 5]); // global
  const local = await makeProduct("Test Inv Local", shopA.id, [10]); // shop A
  const bOnly = await makeProduct("Test Inv B Only", shopB.id, [1]); // shop B
  Object.assign(ids, { urea45: urea.variants[0].id, urea5: urea.variants[1].id, local10: local.variants[0].id, bOnly: bOnly.variants[0].id });
  ids.ureaProduct = urea.product.id;

  await createUserWithRole(`super${DOMAIN}`, "SUPER_ADMIN");
  await createUserWithRole(`admin${DOMAIN}`, "SHOP_ADMIN", shopA.id, { name: "Ramesh Admin" });
  s = as((await login(`super${DOMAIN}`)).cookie);
  a = as((await login(`admin${DOMAIN}`)).cookie);
});

after(async () => {
  srv?.stop();
  await cleanup();
  await sequelize.close();
});

test("pahunch: bina login 401; customer 403; platform ko shop chunni zaroori", async () => {
  assert.equal((await api("/inventory/stock")).status, 401);
  const cust = as((await login(`cust${DOMAIN}`)).cookie);
  assert.equal((await cust.get("/inventory/stock")).status, 403);
  await createUserWithRole(`dp${DOMAIN}`, "DELIVERY_PARTNER", shopA.id);
  const dp = as((await login(`dp${DOMAIN}`)).cookie);
  assert.equal((await dp.post(`/inventory/stock/${ids.local10}/movements`, { type: "add", reason: "purchase", quantity: 1 })).status, 403);
  assert.equal((await s.get("/inventory/stock")).data.code, "SHOP_REQUIRED");
});

test("stock list: apne pack + wo global jo shop ne joda (daam rakha); doosri shop ke nahi; shuru mein 0", async () => {
  // Global pack shop ne abhi joda nahi -> list mein nahi (poora catalog har shop mein nahi)
  let res = await a.get("/inventory/stock?search=test%20inv&limit=100");
  assert.deepEqual(res.data.items.map((i) => i.variantId), [ids.local10]);
  // Shop "apni shop mein jodo" (apna daam) -> ab list mein, stock 0
  for (const v of [ids.urea45, ids.urea5]) assert.equal((await a.put(`/products/${ids.ureaProduct}/variants/${v}/shop-price`, { sellingPrice: 100, isAvailable: true })).status, 200);
  res = await a.get("/inventory/stock?search=test%20inv&limit=100");
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const variants = res.data.items.map((i) => i.variantId);
  assert.ok(variants.includes(ids.urea45) && variants.includes(ids.urea5) && variants.includes(ids.local10));
  assert.ok(!variants.includes(ids.bOnly));
  const urea45 = res.data.items.find((i) => i.variantId === ids.urea45);
  assert.equal(urea45.quantity, 0);
  assert.equal(urea45.stockStatus, "out");
  assert.equal(urea45.variant.name, "45 kg");
  assert.equal((await a.get(`/inventory/stock/${ids.bOnly}`)).data.code, "VARIANT_NOT_FOUND");
});

test("movements: validation; add / remove / set; minus stock nahi", async () => {
  let res = await a.post(`/inventory/stock/${ids.urea45}/movements`, { type: "pink", quantity: -1 });
  assert.equal(res.status, 400);
  assert.deepEqual(res.data.errors, { type: "MOVEMENT_TYPE_INVALID", quantity: "QUANTITY_INVALID" });
  res = await a.post(`/inventory/stock/${ids.urea45}/movements`, { type: "add", reason: "sale", quantity: 5 });
  assert.equal(res.data.code, "REASON_INVALID", "add mein 'sale' wajah nahi");
  res = await a.post(`/inventory/stock/${ids.urea45}/movements`, { type: "add", reason: "other", quantity: 5 });
  assert.equal(res.data.code, "NOTE_REQUIRED");
  res = await a.post(`/inventory/stock/${ids.urea45}/movements`, { type: "add", reason: "purchase", quantity: 5, movementDate: "2999-01-01" });
  assert.equal(res.data.code, "DATE_INVALID", "aage ki tareekh nahi");

  res = await a.post(`/inventory/stock/${ids.urea45}/movements`, { type: "add", reason: "opening", quantity: "100", movementDate: "2026-12-01", note: "Shuru ka stock" });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  assert.equal(res.data.item.quantity, 100);
  assert.equal(res.data.item.available, 100);

  res = await a.post(`/inventory/stock/${ids.urea45}/movements`, { type: "remove", reason: "damaged", quantity: 2.5 });
  assert.equal(res.data.item.quantity, 97.5);

  res = await a.post(`/inventory/stock/${ids.urea45}/movements`, { type: "remove", reason: "sale", quantity: 98 });
  assert.equal(res.status, 409);
  assert.equal(res.data.code, "STOCK_INSUFFICIENT");
  assert.equal(res.data.params.available, 97.5);

  res = await a.post(`/inventory/stock/${ids.urea45}/movements`, { type: "set", reason: "stock_count", quantity: 95, note: "Godown ginti" });
  assert.equal(res.data.item.quantity, 95);
  res = await a.post(`/inventory/stock/${ids.urea45}/movements`, { type: "set", reason: "stock_count", quantity: 0 });
  assert.equal(res.status, 201, "ginti 0 bhi ho sakti hai");
  await a.post(`/inventory/stock/${ids.urea45}/movements`, { type: "add", reason: "purchase", quantity: 40 });

  // Doosri shop ka pack nahi
  assert.equal((await a.post(`/inventory/stock/${ids.bOnly}/movements`, { type: "add", reason: "purchase", quantity: 1 })).status, 404);
});

test("settings: minus stock chalu karne par hi 0 se neeche", async () => {
  let res = await a.get("/inventory/settings");
  assert.deepEqual({ allow: res.data.settings.allowNegativeStock, min: res.data.settings.defaultMinStock }, { allow: false, min: 0 });
  assert.equal((await a.post(`/inventory/stock/${ids.local10}/movements`, { type: "remove", reason: "sale", quantity: 1 })).data.code, "STOCK_INSUFFICIENT");

  res = await a.put("/inventory/settings", { allowNegativeStock: true, shopId: shopB.id });
  assert.equal(res.data.settings.shopId, shopA.id, "shopId bheja to bhi apni shop");
  res = await a.post(`/inventory/stock/${ids.local10}/movements`, { type: "remove", reason: "sale", quantity: 3 });
  assert.equal(res.status, 201);
  assert.equal(res.data.item.quantity, -3);
  assert.equal(res.data.item.stockStatus, "out");
  await a.put("/inventory/settings", { allowNegativeStock: false });
  await a.post(`/inventory/stock/${ids.local10}/movements`, { type: "set", reason: "correction", quantity: 8 });

  assert.equal((await a.put("/inventory/settings", { allowNegativeStock: "haan" })).data.code, "SETTING_INVALID");
  assert.equal((await a.put("/inventory/settings", {})).data.code, "UPDATE_EMPTY");
});

test("min stock alerts: pack ka apna level ya shop default; summary; low/out filter", async () => {
  // urea45 = 40, urea5 = 0, local10 = 8
  let res = await a.patch(`/inventory/stock/${ids.urea45}/min-stock`, { minStock: 50 });
  assert.equal(res.data.item.minStock, 50);
  assert.equal(res.data.item.stockStatus, "low");
  await a.put("/inventory/settings", { defaultMinStock: 10 });
  res = await a.get(`/inventory/stock/${ids.local10}`);
  assert.equal(res.data.item.minLevel, 10, "apna level nahi -> shop default");
  assert.equal(res.data.item.stockStatus, "low");

  res = await a.get("/inventory/stock?stockStatus=low&search=test%20inv");
  assert.deepEqual(res.data.items.map((i) => i.variantId).sort(), [ids.urea45, ids.local10].sort());
  res = await a.get("/inventory/stock?stockStatus=out&search=test%20inv");
  assert.deepEqual(res.data.items.map((i) => i.variantId), [ids.urea5]);
  res = await a.get("/inventory/summary");
  assert.ok(res.data.summary.lowStock >= 2 && res.data.summary.outOfStock >= 1);

  res = await a.patch(`/inventory/stock/${ids.urea45}/min-stock`, { minStock: "" });
  assert.equal(res.data.item.minStock, null);
  assert.equal(res.data.item.minLevel, 10);
  assert.equal((await a.patch(`/inventory/stock/${ids.urea45}/min-stock`, { minStock: -1 })).data.code, "MIN_STOCK_INVALID");
  await a.put("/inventory/settings", { defaultMinStock: 0 });
});

test("reserved (orders ke liye): available ghatta hai; reserved se neeche nahi bech/gin sakte", async () => {
  await reserveStock({ shopId: shopA.id, variantId: ids.urea45, quantity: 30 });
  let res = await a.get(`/inventory/stock/${ids.urea45}`);
  assert.deepEqual([res.data.item.quantity, res.data.item.reserved, res.data.item.available], [40, 30, 10]);

  res = await a.post(`/inventory/stock/${ids.urea45}/movements`, { type: "remove", reason: "sale", quantity: 11 });
  assert.equal(res.data.code, "STOCK_INSUFFICIENT");
  assert.equal(res.data.params.available, 10);
  res = await a.post(`/inventory/stock/${ids.urea45}/movements`, { type: "set", reason: "stock_count", quantity: 20 });
  assert.equal(res.data.code, "STOCK_BELOW_RESERVED");
  await assert.rejects(reserveStock({ shopId: shopA.id, variantId: ids.urea45, quantity: 11 }), { code: "STOCK_INSUFFICIENT" });

  await releaseStock({ shopId: shopA.id, variantId: ids.urea45, quantity: 30 });
  res = await a.get(`/inventory/stock/${ids.urea45}`);
  assert.equal(res.data.item.available, 40);
});

test("ek saath kai badlaav (lock): ginti sahi rahe", async () => {
  await Promise.all(
    Array.from({ length: 10 }, () =>
      applyStockMovement({ shopId: shopA.id, variantId: ids.urea5, type: "add", reason: "purchase", quantity: 1 })
    )
  );
  const res = await a.get(`/inventory/stock/${ids.urea5}`);
  assert.equal(res.data.item.quantity, 10);
});

test("itihaas: tareekh, maatra, pehle/baad, wajah, user; filters; platform admin shop chun kar", async () => {
  let res = await a.get(`/inventory/movements?variantId=${ids.urea45}&limit=100`);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const list = res.data.movements;
  assert.equal(list.length, 5); // opening, damaged, ginti 95, ginti 0, kharid 40 (reserve itihaas mein nahi)
  const opening = list.find((m) => m.reason === "opening");
  assert.deepEqual(
    [opening.type, opening.quantityChange, opening.quantityBefore, opening.quantityAfter, opening.movementDate, opening.note, opening.user.name],
    ["add", 100, 0, 100, "2026-12-01", "Shuru ka stock", "Ramesh Admin"]
  );
  const count = list.find((m) => m.note === "Godown ginti");
  assert.deepEqual([count.type, count.quantityChange, count.quantityAfter], ["set", -2.5, 95]);
  assert.equal(list[0].createdAt >= list[list.length - 1].createdAt, true, "naye pehle");

  res = await a.get(`/inventory/movements?type=remove&search=test%20inv`);
  assert.ok(res.data.movements.length >= 2 && res.data.movements.every((m) => m.type === "remove"));
  res = await a.get(`/inventory/movements?reason=opening&from=2026-12-01&to=2026-12-01`);
  assert.ok(res.data.movements.every((m) => m.reason === "opening"));
  assert.equal((await a.get("/inventory/movements?from=2026-12-05&to=2026-12-01")).data.code, "DATE_RANGE_INVALID");
  assert.equal((await a.get("/inventory/movements?from=kal")).data.code, "DATE_INVALID");

  res = await s.get(`/inventory/movements?shopId=${shopA.id}&variantId=${ids.urea45}`);
  assert.equal(res.data.movements.length, 5);
  res = await s.get(`/inventory/movements?shopId=${shopB.id}&variantId=${ids.urea45}`);
  assert.equal(res.data.movements.length, 0, "shop B ka itihaas alag");
  res = await s.post(`/inventory/stock/${ids.bOnly}/movements`, { type: "add", reason: "opening", quantity: 5, shopId: shopB.id });
  assert.equal(res.status, 201, "platform admin shop B ka stock");
  res = await s.get(`/inventory/stock?shopId=${shopA.id}&sort=available_desc&search=test%20inv`);
  const avail = res.data.items.map((i) => i.available);
  assert.deepEqual(avail, [...avail].sort((x, y) => y - x), "available ke hisaab se sort");
});
