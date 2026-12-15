// Global catalog (daam / GST ke bina) -> shop joda tab dikhe -> GST + daam tay ho tab bike. Asli server + DB.
// Saath mein asli catalog seed: baar-baar chalane par duplicate nahi (idempotent).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { DOMAIN, cleanup, startServer, sequelize, Shop, Category, createUserWithRole } from "./helpers.js";
import { Product, ProductVariant, ProductImage } from "../src/modules/products/models/index.js";
import { StockItem } from "../src/modules/inventory/models/index.js";

let srv;
let api;
let login;
let shopA;
let shopB;
const u = {};
const ids = {};
const as = (cookie) => ({
  get: (p) => api(p, { cookie }),
  put: (p, body) => api(p, { method: "PUT", cookie, body }),
  patch: (p, body) => api(p, { method: "PATCH", cookie, body }),
});

before(async () => {
  await cleanup();
  srv = await startServer(5064);
  ({ api, login } = srv);
  shopA = await Shop.create({ name: "Test Shop Cat A", slug: "test-shop-cat-a" });
  shopB = await Shop.create({ name: "Test Shop Cat B", slug: "test-shop-cat-b" });
  const cat = await Category.create({ name: "Test Cat Fungicides", slug: "test-cat-fungicides" });
  // Asli catalog jaisa: GST null, daam null, specs + source + placeholder tasveer
  const p = await Product.create({
    name: "Test Cat Godiwa",
    slug: "test-cat-godiwa",
    categoryId: cat.id,
    unit: "ml",
    gstRate: null,
    shopId: null,
    manufacturer: "Test Manufacturer Ltd.",
    specifications: [{ label: "Active ingredients", value: "Azoxystrobin 18.2% w/w" }],
    sourceUrl: "https://example.com/godiwa",
    catalogKey: "test-cat-godiwa",
  });
  ids.product = p.id;
  ids.variant = (await ProductVariant.create({ productId: p.id, shopId: null, name: "100 ml", packSize: 100, sku: "TESTCAT-GODIWA-100", sellingPrice: null, purchasePrice: null })).id;
  await ProductImage.create({ productId: p.id, url: "https://example.com/placeholder.svg", altText: "Test Cat Godiwa - placeholder image", license: "AgriQuick placeholder", source: "Generated" });

  await createUserWithRole(`catsuper${DOMAIN}`, "SUPER_ADMIN");
  await createUserWithRole(`catadmin${DOMAIN}`, "SHOP_ADMIN", shopA.id);
  await createUserWithRole(`catadminb${DOMAIN}`, "SHOP_ADMIN", shopB.id);
  await createUserWithRole(`catcust${DOMAIN}`, "CUSTOMER", shopA.id);
  for (const [k, email] of [["s", "catsuper"], ["a", "catadmin"], ["b", "catadminb"], ["c", "catcust"]]) u[k] = as((await login(`${email}${DOMAIN}`)).cookie);
});

after(async () => {
  srv?.stop();
  await StockItem.destroy({ where: { productId: ids.product } });
  await Product.destroy({ where: { id: ids.product } });
  await cleanup();
  await sequelize.close();
});

const catalogHas = async (shopId) => (await u.c.get(`/cart/catalog?shopId=${shopId}&search=Test%20Cat&limit=48`)).data.products.some((p) => p.id === ids.product);

test("global catalog: daam / GST nahi -> shop admin ko 'joda nahi', customer ko nahi dikhta; specs aur source milte hain", async () => {
  const res = await u.a.get(`/products/${ids.product}`);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const p = res.data.product;
  assert.deepEqual([p.gstRate, p.inShop, p.priceRange, p.variants[0].sellingPrice, p.variants[0].priceSet], [null, false, null, null, false]);
  assert.equal(p.manufacturer, "Test Manufacturer Ltd.");
  assert.deepEqual(p.specifications, [{ label: "Active ingredients", value: "Azoxystrobin 18.2% w/w" }]);
  assert.equal(p.images[0].license, "AgriQuick placeholder");
  const mine = (await u.a.get("/products?scope=mine&search=Test%20Cat")).data.products;
  assert.equal(mine.length, 0);
  assert.equal(await catalogHas(shopA.id), false);
  assert.equal((await u.c.get(`/cart/catalog/${ids.product}?shopId=${shopA.id}`)).status, 404);
});

test("shop A apna daam rakhe -> 'meri shop mein'; GST tay nahi to bhi bikta nahi; super admin GST tay kare -> customer ko dikhe (sirf shop A)", async () => {
  let res = await u.a.put(`/products/${ids.product}/variants/${ids.variant}/shop-price`, { sellingPrice: 450, isAvailable: true });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.product.inShop, true);
  assert.deepEqual((await u.a.get("/products?scope=mine&search=Test%20Cat")).data.products.map((p) => p.id), [ids.product]);
  assert.equal(await catalogHas(shopA.id), false); // GST abhi null

  res = await u.s.patch(`/products/${ids.product}`, { gstRate: 18 });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.product.gstRate, 18);
  assert.equal(await catalogHas(shopA.id), true);
  assert.equal(await catalogHas(shopB.id), false); // shop B ne joda nahi

  res = await u.c.get(`/cart/catalog/${ids.product}?shopId=${shopA.id}`);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const card = res.data.product;
  assert.equal(card.variants[0].price, 450);
  assert.equal(card.manufacturer, "Test Manufacturer Ltd.");
  assert.equal(card.sourceUrl, "https://example.com/godiwa");
  assert.equal(card.imageDetails[0].altText, "Test Cat Godiwa - placeholder image");
  assert.equal((await u.b.get(`/products/${ids.product}`)).data.product.inShop, false);
});

test("shop B sirf stock rakhe (daam nahi) -> shop mein hai par bikta nahi (catalog daam null)", async () => {
  const v = await ProductVariant.findByPk(ids.variant);
  await StockItem.create({ shopId: shopB.id, productId: ids.product, variantId: v.id, quantity: 5 });
  assert.equal((await u.b.get(`/products/${ids.product}`)).data.product.inShop, true);
  assert.equal(await catalogHas(shopB.id), false);
});

test("super admin GST 'tay nahi' (null) wapas rakh sakta hai; galat GST mana", async () => {
  assert.equal((await u.s.patch(`/products/${ids.product}`, { gstRate: 7 })).data.errors.gstRate, "GST_RATE_INVALID");
  const res = await u.s.patch(`/products/${ids.product}`, { gstRate: null });
  assert.equal(res.data.product.gstRate, null);
  assert.equal(await catalogHas(shopA.id), false);
});

test("asli catalog seed: dobara chalane par sab skip (duplicate nahi), har product ke paas source + tasveer ka license", async () => {
  const run = () => spawnSync(process.execPath, ["src/scripts/seed-catalog.js"], { encoding: "utf8", env: { ...process.env, NOTIFY_CONSOLE_QUIET: "true" } });
  const first = run();
  assert.equal(first.status, 0, first.stderr);
  const before = await Product.count({ where: { shopId: null } });
  const second = run();
  assert.equal(second.status, 0, second.stderr);
  assert.match(second.stdout, /products\s*│\s*0\s*│\s*\d+/); // inserted 0
  assert.equal(await Product.count({ where: { shopId: null } }), before);
  const seeded = await Product.findAll({ where: { catalogKey: { [sequelize.Sequelize.Op.like]: "%-%" } }, include: [{ model: ProductImage, as: "images" }] });
  const real = seeded.filter((p) => !p.catalogKey.startsWith("test-"));
  assert.ok(real.length >= 30);
  // GST: catalog seed khud nahi bharta - tay hai to sirf "sample store data" (db:seed-store) ke record se
  const [stores] = await sequelize.query(`SELECT value FROM app_settings WHERE key LIKE 'store-sample.shop.%'`);
  const gstByStore = new Set(stores.flatMap((r) => r.value.gstSet || []));
  for (const p of real) {
    assert.ok(p.sourceUrl?.startsWith("https://"), p.catalogKey);
    assert.ok(p.gstRate === null || gstByStore.has(p.id), p.catalogKey);
    assert.ok(p.images[0]?.license && p.images[0]?.altText, p.catalogKey);
  }
  const variants = await ProductVariant.findAll({ where: { productId: real.map((p) => p.id) } });
  assert.ok(variants.every((v) => v.sellingPrice === null && v.purchasePrice === null)); // koi daam nahi
});
