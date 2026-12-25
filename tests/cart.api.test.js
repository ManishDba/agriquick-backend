// Cart & Wishlist (/api/cart) - asli server + asli database.
// Shop ka daam, stock / band pack ki jaanch, shop-wise cart, checkout jaanch, wishlist.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { DOMAIN, cleanup, startServer, sequelize, Shop, Category, createUserWithRole } from "./helpers.js";
import { Product, ProductVariant, VariantShopPrice } from "../src/modules/products/models/index.js";
import { StockItem, InventorySetting } from "../src/modules/inventory/models/index.js";

let srv;
let api;
let login;
let shopA;
let shopB;
let c; // CUSTOMER (shop A)
let c2; // doosra customer
const ids = {};

const as = (cookie) => ({
  get: (path) => api(path, { cookie }),
  post: (path, body) => api(path, { method: "POST", cookie, body }),
  put: (path, body) => api(path, { method: "PUT", cookie, body }),
  patch: (path, body) => api(path, { method: "PATCH", cookie, body }),
  del: (path) => api(path, { method: "DELETE", cookie }),
});

const product = async (name, shopId, { price, gstRate = 5, taxInclusive = true, status = "active", packs = [1] } = {}) => {
  const p = await Product.create({ name, slug: name.toLowerCase().replace(/\s+/g, "-"), categoryId: ids.cat, unit: "kg", gstRate, taxInclusive, shopId, status });
  const variants = [];
  for (const [i, pack] of packs.entries()) {
    variants.push(
      await ProductVariant.create({ productId: p.id, shopId, packSize: pack, sku: `${name.replace(/\W/g, "").toUpperCase()}-${pack}`, sellingPrice: price * (i + 1), purchasePrice: price / 2, sortOrder: i })
    );
  }
  return { product: p, variants };
};

const stock = (shopId, v, quantity, reserved = 0) =>
  StockItem.upsert({ shopId, productId: v.productId, variantId: v.id, quantity, reserved });

before(async () => {
  await cleanup();
  srv = await startServer(5084);
  ({ api, login } = srv);
  shopA = await Shop.create({ name: "Test Shop Cart A", slug: "test-shop-cart-a" });
  shopB = await Shop.create({ name: "Test Shop Cart B", slug: "test-shop-cart-b" });
  ids.shopOff = (await Shop.create({ name: "Test Shop Cart Off", slug: "test-shop-cart-off", status: "inactive" })).id;
  ids.cat = (await Category.create({ name: "Test Cart Cat", slug: "test-cart-cat" })).id;

  // Global urea: 2 pack (45 kg = 300, 90 kg = 600); shop A ka apna daam 45 kg = 280
  const urea = await product("Test Cart Urea", null, { price: 300, packs: [45, 90] });
  ids.ureaP = urea.product.id;
  [ids.urea45, ids.urea90] = urea.variants.map((v) => v.id);
  await VariantShopPrice.create({ variantId: ids.urea45, shopId: shopA.id, sellingPrice: 280 });
  // Shop A mein 90 kg pack nahi bikta
  await VariantShopPrice.create({ variantId: ids.urea90, shopId: shopA.id, isAvailable: false });
  // Shop A ka DAP: GST upar se (18%)
  const dap = await product("Test Cart DAP", shopA.id, { price: 1000, gstRate: 18, taxInclusive: false });
  ids.dapP = dap.product.id;
  ids.dap = dap.variants[0].id;
  // Shop A: stock khatam wala, band product, shop B ka product
  const zinc = await product("Test Cart Zinc", shopA.id, { price: 50 });
  ids.zincP = zinc.product.id;
  ids.zinc = zinc.variants[0].id;
  ids.offP = (await product("Test Cart Band", shopA.id, { price: 10, status: "inactive" })).product.id;
  ids.bOnly = (await product("Test Cart B Only", shopB.id, { price: 20 })).variants[0].id;

  await stock(shopA.id, urea.variants[0], 10, 2); // available 8
  await stock(shopA.id, dap.variants[0], 5);
  await stock(shopB.id, urea.variants[0], 3);

  await createUserWithRole(`cust${DOMAIN}`, "CUSTOMER", shopA.id);
  await createUserWithRole(`cust2${DOMAIN}`, "CUSTOMER", shopA.id);
  c = as((await login(`cust${DOMAIN}`)).cookie);
  c2 = as((await login(`cust2${DOMAIN}`)).cookie);
});

after(async () => {
  srv?.stop();
  await cleanup();
  await sequelize.close();
});

test("pahunch: bina login 401; shop admin/delivery 403; shop chahiye aur chalu", async () => {
  assert.equal((await api("/cart")).status, 401);
  await createUserWithRole(`admin${DOMAIN}`, "SHOP_ADMIN", shopA.id);
  const a = as((await login(`admin${DOMAIN}`)).cookie);
  assert.equal((await a.get("/cart")).data.code, "PERMISSION_DENIED");
  await createUserWithRole(`dp${DOMAIN}`, "DELIVERY_PARTNER", shopA.id);
  const dp = as((await login(`dp${DOMAIN}`)).cookie);
  assert.equal((await dp.post("/cart/items", { variantId: ids.dap })).status, 403);

  // Bina shop wala customer (self signup): shop batani padegi
  const free = as((await login(`free${DOMAIN}`)).cookie);
  assert.equal((await free.get("/cart")).data.code, "SHOP_REQUIRED");
  assert.equal((await free.get(`/cart?shopId=${ids.shopOff}`)).data.code, "SHOP_NOT_FOUND");
  assert.equal((await free.get("/cart?shopId=abc")).data.code, "SHOP_INVALID");
  const res = await free.get(`/cart?shopId=${shopB.id}`);
  assert.equal(res.status, 200);
  assert.equal(res.data.cart.shopId, shopB.id);
});

test("shops + catalog: shop ka daam, band/doosri shop ke product nahi, stock haalat, filters", async () => {
  const shops = (await c.get("/cart/shops")).data.shops.map((s) => s.id);
  assert.ok(shops.includes(shopA.id) && shops.includes(shopB.id));
  assert.ok(!shops.includes(ids.shopOff));

  let res = await c.get("/cart/catalog?search=Test%20Cart&limit=48");
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.shopId, shopA.id); // apni shop
  const byId = Object.fromEntries(res.data.products.map((p) => [p.id, p]));
  assert.deepEqual(Object.keys(byId).map(Number).sort(), [ids.ureaP, ids.dapP, ids.zincP].sort()); // band + shop B nahi
  const urea = byId[ids.ureaP];
  assert.deepEqual(urea.variants.map((v) => [v.id, v.price, v.stock, v.state]), [[ids.urea45, 280, 8, "ok"]]); // 90 kg nahi bikta
  assert.equal(byId[ids.zincP].status, "out_of_stock");
  assert.equal(byId[ids.zincP].variants[0].maxQuantity, 0);

  res = await c.get("/cart/catalog?search=Test%20Cart&inStock=true&sort=price_desc");
  assert.deepEqual(res.data.products.map((p) => p.id), [ids.dapP, ids.ureaP]);
  res = await c.get(`/cart/catalog?shopId=${shopB.id}&search=Test%20Cart`);
  assert.deepEqual(res.data.products.map((p) => p.id).sort(), [ids.ureaP, (await ProductVariant.findByPk(ids.bOnly)).productId].sort());
  assert.equal(res.data.products.find((p) => p.id === ids.ureaP).variants[0].price, 300); // shop B: catalog daam
  assert.equal((await c.get("/cart/catalog?sort=cheap")).data.code, "SORT_INVALID");
});

test("jodna: validation, band/doosri shop/stock ki jaanch, dobara jodne par maatra badhe", async () => {
  let res = await c.post("/cart/items", { variantId: "x", quantity: 0 });
  assert.equal(res.status, 400);
  assert.deepEqual(res.data.errors, { variantId: "VARIANT_INVALID", quantity: "CART_QUANTITY_INVALID" });
  assert.equal((await c.post("/cart/items", { variantId: ids.dap, quantity: 1000 })).data.errors.quantity, "QUANTITY_TOO_HIGH");
  assert.equal((await c.post("/cart/items", { variantId: ids.dap, quantity: 1.5 })).data.errors.quantity, "CART_QUANTITY_INVALID");

  assert.equal((await c.post("/cart/items", { variantId: ids.bOnly })).data.code, "VARIANT_NOT_FOUND"); // shop B ka
  assert.equal((await c.post("/cart/items", { variantId: ids.urea90 })).data.code, "PRODUCT_UNAVAILABLE"); // shop mein nahi bikta
  assert.equal((await c.post("/cart/items", { variantId: ids.zinc })).data.code, "OUT_OF_STOCK");
  res = await c.post("/cart/items", { variantId: ids.urea45, quantity: 9 });
  assert.equal(res.data.code, "STOCK_INSUFFICIENT");
  assert.equal(res.data.params.available, 8); // 10 - 2 reserved

  res = await c.post("/cart/items", { variantId: ids.urea45, quantity: "2" });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  res = await c.post("/cart/items", { variantId: ids.urea45 }); // +1
  assert.equal(res.data.cart.items.length, 1);
  assert.equal(res.data.cart.items[0].quantity, 3);
  assert.equal((await c.post("/cart/items", { variantId: ids.urea45, quantity: 6 })).data.code, "STOCK_INSUFFICIENT"); // 3 + 6 > 8

  res = await c.post("/cart/items", { variantId: ids.dap, quantity: 1 });
  const { items, summary, ready } = res.data.cart;
  const urea = items.find((l) => l.variantId === ids.urea45);
  assert.equal(urea.unitPrice, 280);
  assert.equal(urea.lineTotal, 840);
  assert.equal(urea.variantName, "45 kg");
  assert.equal(urea.maxQuantity, 8);
  // 840 (GST shamil) + 1000 (+18% upar se)
  assert.deepEqual(summary, { itemCount: 2, totalQuantity: 4, subtotal: 1840, gstIncluded: 40, gstExtra: 180, total: 2020, mrpSaved: 0, issues: 0 });
  assert.equal(ready, true);
  ids.ureaLine = urea.id;
  ids.dapLine = items.find((l) => l.variantId === ids.dap).id;
});

test("maatra badalna / hatana: sirf apni line, badhane par stock jaanch", async () => {
  assert.equal((await c2.patch(`/cart/items/${ids.ureaLine}`, { quantity: 1 })).data.code, "CART_ITEM_NOT_FOUND");
  assert.equal((await c2.del(`/cart/items/${ids.ureaLine}`)).status, 404);
  assert.equal((await c.patch(`/cart/items/${ids.ureaLine}`, {})).data.errors.quantity, "CART_QUANTITY_INVALID");

  let res = await c.patch(`/cart/items/${ids.dapLine}`, { quantity: 6 });
  assert.equal(res.data.code, "STOCK_INSUFFICIENT");
  res = await c.patch(`/cart/items/${ids.dapLine}`, { quantity: 5 });
  assert.equal(res.status, 200);
  assert.equal(res.data.cart.items.find((l) => l.id === ids.dapLine).quantity, 5);
  res = await c.del(`/cart/items/${ids.dapLine}`);
  assert.deepEqual(res.data.cart.items.map((l) => l.id), [ids.ureaLine]);
  assert.equal((await c.del(`/cart/items/${ids.dapLine}`)).status, 404);
});

test("shop-wise cart: shop B ki cart alag; doosre customer ki alag", async () => {
  let res = await c.post("/cart/items", { shopId: shopB.id, variantId: ids.urea45, quantity: 2 });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  assert.equal(res.data.cart.items[0].unitPrice, 300); // shop B ka daam
  assert.equal((await c.get(`/cart?shopId=${shopB.id}`)).data.cart.items.length, 1);
  assert.deepEqual((await c.get("/cart")).data.cart.items.map((l) => l.variantId), [ids.urea45]); // shop A
  assert.equal((await c2.get("/cart")).data.cart.items.length, 0);

  res = await c.del(`/cart?shopId=${shopB.id}`);
  assert.equal(res.data.cart.items.length, 0);
  assert.equal((await c.get("/cart")).data.cart.items.length, 1); // shop A bachi
});

test("checkout jaanch: stock ghata / pack band / daam badla; minus stock setting", async () => {
  assert.equal((await c2.post("/cart/validate", {})).data.code, "CART_EMPTY");
  await c.patch(`/cart/items/${ids.ureaLine}`, { quantity: 5 });
  assert.equal((await c.post("/cart/validate", {})).status, 200);

  // Stock ghat gaya (doosri bikri): 5 > 3 -> low_stock, total mein phir bhi
  await StockItem.update({ quantity: 5 }, { where: { shopId: shopA.id, variantId: ids.urea45 } });
  await VariantShopPrice.update({ sellingPrice: 290 }, { where: { variantId: ids.urea45, shopId: shopA.id } });
  let res = await c.post("/cart/validate", {});
  assert.equal(res.status, 409);
  assert.equal(res.data.code, "CART_NOT_READY");
  assert.deepEqual(res.data.errors, { [`items.${ids.ureaLine}`]: "low_stock" });
  let cart = (await c.get("/cart")).data.cart;
  assert.equal(cart.ready, false);
  assert.equal(cart.items[0].priceChanged, true);
  assert.equal(cart.items[0].unitPrice, 290);
  assert.equal(cart.summary.total, 1450);
  // Ghatana chalta hai (stock se upar hote hue bhi), badhana nahi
  assert.equal((await c.patch(`/cart/items/${ids.ureaLine}`, { quantity: 4 })).status, 200);
  assert.equal((await c.patch(`/cart/items/${ids.ureaLine}`, { quantity: 3 })).data.cart.ready, true);

  // Pack shop mein band: unavailable, total se bahar, maatra nahi badalti
  await VariantShopPrice.update({ isAvailable: false }, { where: { variantId: ids.urea45, shopId: shopA.id } });
  cart = (await c.get("/cart")).data.cart;
  assert.equal(cart.items[0].issue, "unavailable");
  assert.equal(cart.summary.total, 0);
  assert.equal((await c.patch(`/cart/items/${ids.ureaLine}`, { quantity: 1 })).data.code, "PRODUCT_UNAVAILABLE");
  assert.equal((await c.post("/cart/validate", {})).data.errors[`items.${ids.ureaLine}`], "unavailable");
  await VariantShopPrice.update({ isAvailable: true }, { where: { variantId: ids.urea45, shopId: shopA.id } });

  // Shop minus stock mein bechti hai: stock rok nahi
  await InventorySetting.upsert({ shopId: shopA.id, allowNegativeStock: true });
  res = await c.post("/cart/items", { variantId: ids.zinc, quantity: 4 });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  assert.equal((await c.post("/cart/validate", {})).status, 200);
  await InventorySetting.upsert({ shopId: shopA.id, allowNegativeStock: false });
  assert.equal((await c.get("/cart")).data.cart.items.find((l) => l.variantId === ids.zinc).issue, "out_of_stock");
});

test("ek saath kai 'Add': maatra sahi (row lock)", async () => {
  await stock(shopA.id, await ProductVariant.findByPk(ids.dap), 50);
  const results = await Promise.all(Array.from({ length: 6 }, () => c2.post("/cart/items", { variantId: ids.dap, quantity: 1 })));
  assert.deepEqual(results.map((r) => r.status), Array(6).fill(201));
  const cart = (await c2.get("/cart")).data.cart;
  assert.equal(cart.items.length, 1);
  assert.equal(cart.items[0].quantity, 6);
});

test("wishlist: jodna (dobara bhi theek), card par haalat, catalog nishaan, hatana", async () => {
  assert.equal((await c.put(`/cart/wishlist/${ids.offP}`, {})).data.code, "PRODUCT_UNAVAILABLE");
  assert.equal((await c.put(`/cart/wishlist/999999`, {})).data.code, "PRODUCT_NOT_FOUND");
  const bProduct = (await ProductVariant.findByPk(ids.bOnly)).productId;
  assert.equal((await c.put(`/cart/wishlist/${bProduct}`, {})).data.code, "PRODUCT_NOT_FOUND"); // shop B ka, shop A mein nahi
  assert.equal((await c.put(`/cart/wishlist/${bProduct}`, { shopId: shopB.id })).status, 200); // shop B ki wishlist

  assert.equal((await c.put(`/cart/wishlist/${ids.zincP}`, {})).data.inWishlist, true);
  assert.equal((await c.put(`/cart/wishlist/${ids.zincP}`, {})).status, 200);
  await c.put(`/cart/wishlist/${ids.dapP}`, {});
  let res = await c.get("/cart/wishlist");
  assert.deepEqual(res.data.products.map((p) => p.id), [ids.dapP, ids.zincP]); // naya pehle
  assert.equal(res.data.products[1].status, "out_of_stock");
  assert.equal((await c2.get("/cart/wishlist")).data.products.length, 0);

  const catalog = (await c.get("/cart/catalog?search=Test%20Cart")).data.products;
  assert.equal(catalog.find((p) => p.id === ids.zincP).inWishlist, true);
  assert.equal(catalog.find((p) => p.id === ids.ureaP).inWishlist, false);
  assert.equal(catalog.find((p) => p.id === ids.ureaP).variants[0].cartQuantity, 3);

  // Product band ho gaya: wishlist mein rehta hai, "unavailable"
  await Product.update({ status: "inactive" }, { where: { id: ids.dapP } });
  res = await c.get("/cart/wishlist");
  assert.equal(res.data.products.find((p) => p.id === ids.dapP).status, "unavailable");
  await Product.update({ status: "active" }, { where: { id: ids.dapP } });

  res = await c.del(`/cart/wishlist/${ids.zincP}`);
  assert.equal(res.data.inWishlist, false);
  assert.equal((await c.del(`/cart/wishlist/${ids.zincP}`)).status, 200);
  assert.deepEqual((await c.get("/cart/wishlist")).data.products.map((p) => p.id), [ids.dapP]);
});

// ---------- Guest (bina login): dekhna + browser cart ka hisaab; login ke baad account mein jodna ----------
test("guest: bina login catalog + product page (cart nishaan nahi); guest cart ka hisaab (save nahi)", async () => {
  let res = await api(`/cart/catalog?shopId=${shopA.id}&search=Test%20Cart&limit=48`);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const dapCard = res.data.products.find((p) => p.id === ids.dapP);
  assert.ok(dapCard);
  assert.ok(dapCard.variants.every((v) => v.cartQuantity === 0));
  assert.equal((await api(`/cart/catalog/${ids.dapP}?shopId=${shopA.id}`)).status, 200);
  assert.equal((await api("/cart/shops")).status, 200);
  // Product page ke saath public: rating ka saar, chhape reviews, chalu offers (likhna / eligible login se hi)
  assert.equal((await api(`/reviews/summary?productIds=${ids.dapP}`)).status, 200);
  assert.equal((await api(`/reviews/products/${ids.dapP}`)).status, 200);
  assert.equal((await api(`/offers/active?shopId=${shopA.id}`)).status, 200);
  assert.equal((await api("/reviews/eligible")).status, 401);

  res = await api("/cart/guest/preview", { method: "POST", body: { shopId: shopA.id, items: [{ variantId: ids.dap, quantity: 2 }, { variantId: ids.bOnly, quantity: 1 }] } });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const lines = res.data.cart.items;
  assert.deepEqual(lines.map((l) => [l.variantId, l.issue]), [[ids.dap, null], [ids.bOnly, "unavailable"]]); // doosri shop ka pack nahi
  assert.equal(lines[0].id, ids.dap); // guest line ka id = variant
  assert.equal(res.data.cart.ready, false);
  assert.equal((await api("/cart/guest/preview", { method: "POST", body: { shopId: shopA.id, items: [{ variantId: "x" }] } })).data.errors["items.0.variantId"], "VARIANT_INVALID");
  assert.equal((await api("/cart/merge", { method: "POST", body: { shopId: shopA.id, items: [] } })).status, 401);
});

test("login ke baad guest cart account mein judti hai (pehle wali maatra + nayi); na milne wala pack chhut jaata hai", async () => {
  const guest = as((await login(`guestbuyer${DOMAIN}`)).cookie);
  await guest.post("/cart/items", { shopId: shopA.id, variantId: ids.dap, quantity: 1 });
  const res = await guest.post("/cart/merge", { shopId: shopA.id, items: [{ variantId: ids.dap, quantity: 2 }, { variantId: ids.bOnly, quantity: 1 }] });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.deepEqual(res.data.cart.items.map((l) => [l.variantId, l.quantity]), [[ids.dap, 3]]);
  assert.deepEqual(res.data.skipped.map((s) => [s.variantId, s.code]), [[ids.bOnly, "VARIANT_NOT_FOUND"]]);
});
