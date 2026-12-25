// MRP aur chhoot: hisaab, product form, shop ka apna MRP, dukaan, cart, billing. Asli server + DB.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { DOMAIN, cleanup, startServer, sequelize, Shop, Category, createUserWithRole } from "./helpers.js";
import { Product, ProductVariant } from "../src/modules/products/models/index.js";
import { StockItem } from "../src/modules/inventory/models/index.js";
import { isAboveMrp, mrpOffer } from "../src/core/pricing.js";

let srv, shop, cat, own, globalP, globalV;
const u = {};
const as = (cookie) => (path, method = "GET", body) => srv.api(path, { method, cookie, body });
const body = (variants, extra = {}) => ({ name: "Test Mrp Urea", categoryId: cat.id, unit: "kg", gstRate: 5, taxInclusive: true, variants, ...extra });
const pack = (extra = {}) => ({ packSize: 45, sellingPrice: 240, mrp: 300, ...extra });
const card = async (id) => (await u.c(`/cart/catalog/${id}?shopId=${shop.id}`)).data.product.variants[0];
const stock = (productId, variantId) => StockItem.create({ shopId: shop.id, productId, variantId, quantity: 50 });

before(async () => {
  await cleanup();
  srv = await startServer(5066);
  shop = await Shop.create({ name: "Test Shop Mrp", slug: "test-shop-mrp" });
  cat = await Category.create({ name: "Test Cat Mrp", slug: "test-cat-mrp" });
  globalP = await Product.create({ name: "Test Mrp Global", slug: "test-mrp-global", categoryId: cat.id, unit: "ml", gstRate: 18, taxInclusive: true, shopId: null });
  globalV = await ProductVariant.create({ productId: globalP.id, shopId: null, packSize: 100, sku: "TESTMRP-GLOBAL", sellingPrice: null, mrp: 500 });
  for (const [k, role] of [["a", "SHOP_ADMIN"], ["c", "CUSTOMER"]]) {
    await createUserWithRole(`mrp${k}${DOMAIN}`, role, shop.id);
    u[k] = as((await srv.login(`mrp${k}${DOMAIN}`)).cookie);
  }
});

after(async () => {
  srv?.stop();
  const ids = [own, globalP?.id].filter(Boolean);
  await StockItem.destroy({ where: { productId: ids } });
  await Product.destroy({ where: { id: ids } });
  await cleanup();
  await sequelize.close();
});

test("hisaab: % neeche gol, GST alag ho to jodkar, MRP na ho / kam na ho to chhoot nahi", () => {
  const of = (mrp, price, gstRate = 0, taxInclusive = true) => mrpOffer({ mrp, price, gstRate, taxInclusive });
  assert.deepEqual(of(300, 240), { mrp: 300, saved: 60, offPercent: 20 });
  assert.deepEqual(of("1150.00", 862.5), { mrp: 1150, saved: 287.5, offPercent: 25 });
  assert.equal(of(1000, 801).offPercent, 19);
  assert.deepEqual(of(1000, 999), { mrp: 1000, saved: 1, offPercent: 0 });
  assert.deepEqual(of(118, 90, 18, false), { mrp: 118, saved: 11.8, offPercent: 10 });
  for (const none of [of(null, 100), of(100, 100), of(100, 120), of(118, 100, 18, false)]) assert.deepEqual(none, { mrp: null, saved: 0, offPercent: 0 });
  assert.equal(isAboveMrp({ mrp: 110, price: 100, gstRate: 18, taxInclusive: false }), true);
  assert.equal(isAboveMrp({ mrp: null, price: 100, gstRate: 18, taxInclusive: false }), false);
});

test("product form: MRP save, MRP se upar daam nahi, galat MRP nahi", async () => {
  const above = await u.a("/products", "POST", body([pack({ sellingPrice: 301 })]));
  assert.equal(above.status, 400);
  assert.equal(above.data.errors["variants.0.sellingPrice"], "SELLING_ABOVE_MRP");
  const gst = await u.a("/products", "POST", body([pack({ sellingPrice: 290 })], { taxInclusive: false })); // 290 + 5% > 300
  assert.equal(gst.data.errors["variants.0.sellingPrice"], "SELLING_ABOVE_MRP");
  for (const mrp of ["abc", 0, -5]) assert.equal((await u.a("/products", "POST", body([pack({ mrp })]))).data.errors["variants.0.mrp"], "MRP_INVALID");

  const res = await u.a("/products", "POST", body([pack()]));
  assert.equal(res.status, 201, JSON.stringify(res.data));
  own = res.data.product.id;
  const v = res.data.product.variants[0];
  assert.deepEqual([v.mrp, v.sellingPrice, v.offPercent], [300, 240, 20]);
  await stock(own, v.id);
});

test("dukaan, cart, billing: MRP + % ; cart mein kul bachat", async () => {
  const v = await card(own);
  assert.deepEqual([v.mrp, v.price, v.saved, v.offPercent], [300, 240, 60, 20]);
  const { cart } = (await u.c("/cart/items", "POST", { shopId: shop.id, variantId: v.id, quantity: 3 })).data;
  assert.deepEqual([cart.items[0].mrp, cart.items[0].offPercent, cart.items[0].lineSaved], [300, 20, 180]);
  assert.deepEqual([cart.summary.total, cart.summary.mrpSaved], [720, 180]); // MRP se total nahi badalta
  const pos = (await u.a("/pos/products?search=Test%20Mrp")).data.products.find((p) => p.variantId === v.id);
  assert.deepEqual([pos.price, pos.mrp, pos.offPercent], [240, 300, 20]);
});

test("badlo: MRP bheja hi nahi (purana app) to bacha rahe; khaali = hatao", async () => {
  const { id } = (await u.a(`/products/${own}`)).data.product.variants[0];
  let res = await u.a(`/products/${own}`, "PATCH", body([{ id, packSize: 45, sellingPrice: 270 }]));
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.deepEqual([res.data.product.variants[0].mrp, res.data.product.variants[0].offPercent], [300, 10]);
  res = await u.a(`/products/${own}`, "PATCH", body([{ id, packSize: 45, sellingPrice: 310 }])); // purane MRP 300 se upar
  assert.equal(res.data.errors["variants.0.sellingPrice"], "SELLING_ABOVE_MRP");
  res = await u.a(`/products/${own}`, "PATCH", body([{ id, packSize: 45, sellingPrice: 310, mrp: "" }]));
  assert.equal(res.data.product.variants[0].mrp, null);
  assert.deepEqual([(await card(own)).mrp, (await card(own)).offPercent], [null, 0]);
});

test("global product: catalog ka MRP, shop ka apna MRP usse upar", async () => {
  const path = `/products/${globalP.id}/variants/${globalV.id}/shop-price`;
  const above = await u.a(path, "PUT", { sellingPrice: 501 });
  assert.equal(above.data.errors?.sellingPrice, "SELLING_ABOVE_MRP", JSON.stringify(above.data));
  assert.equal((await u.a(`/products/${globalP.id}`)).data.product.variants[0].hasShopPrice, false); // galti par kuch save nahi
  let v = (await u.a(path, "PUT", { sellingPrice: 400 })).data.product.variants[0];
  assert.deepEqual([v.mrp, v.offPercent], [500, 20]);
  await stock(globalP.id, globalV.id);
  assert.equal((await card(globalP.id)).offPercent, 20);
  v = (await u.a(path, "PUT", { sellingPrice: 400, mrp: 800 })).data.product.variants[0];
  assert.deepEqual([v.mrp, v.catalogPrice.mrp, v.offPercent], [800, 500, 50]);
  assert.deepEqual([(await card(globalP.id)).mrp, (await card(globalP.id)).offPercent], [800, 50]);
});
