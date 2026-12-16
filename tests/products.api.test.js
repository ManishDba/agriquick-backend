// Product Management (/api/products) - asli server + asli database.
// Test data ke naam "Test ..." se shuru (cleanup unhe pehchanta hai).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { DOMAIN, cleanup, startServer, sequelize, Shop, Category, Brand, Supplier, createUserWithRole } from "./helpers.js";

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
  put: (path, body) => api(path, { method: "PUT", cookie, body }),
  del: (path) => api(path, { method: "DELETE", cookie }),
  cookie,
});

const create = async (who, body) => {
  const res = await who.post("/products", body);
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return res.data.product;
};

before(async () => {
  await cleanup();
  srv = await startServer(5087, { STORAGE_DRIVER: "local" });
  ({ api, login } = srv);
  shopA = await Shop.create({ name: "Test Shop Prod A", slug: "test-shop-prod-a" });
  shopB = await Shop.create({ name: "Test Shop Prod B", slug: "test-shop-prod-b" });
  // Category/brand/supplier (models seedhe; unki APIs apne tests mein jaanchi ja chuki hain)
  const khad = await Category.create({ name: "Test Prod Khad", slug: "test-prod-khad" });
  const urea = await Category.create({ name: "Test Prod Urea", slug: "test-prod-urea", parentId: khad.id });
  const bCat = await Category.create({ name: "Test Prod B Cat", slug: "test-prod-b-cat", shopId: shopB.id });
  const iffco = await Brand.create({ name: "Test Prod IFFCO", slug: "test-prod-iffco" });
  const supA = await Supplier.create({ shopId: shopA.id, name: "Test Supplier A", phone: "+919822045190" });
  const supB = await Supplier.create({ shopId: shopB.id, name: "Test Supplier B", phone: "+919822045191" });
  Object.assign(ids, { khad: khad.id, urea: urea.id, bCat: bCat.id, iffco: iffco.id, supA: supA.id, supB: supB.id });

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

test("pahunch: bina login 401; customer 403; delivery partner 403", async () => {
  assert.equal((await api("/products")).status, 401);
  const cust = as((await login(`cust${DOMAIN}`)).cookie);
  assert.equal((await cust.get("/products")).status, 403);
  await createUserWithRole(`dp${DOMAIN}`, "DELIVERY_PARTNER", shopA.id);
  const dp = as((await login(`dp${DOMAIN}`)).cookie);
  assert.equal((await dp.post("/products", {})).status, 403);
});

test("validation: product aur variants (galti sahi row par)", async () => {
  const res = await s.post("/products", {
    name: "",
    unit: "tonne",
    gstRate: 7,
    taxInclusive: "haan",
    variants: [
      { packSize: 45, sellingPrice: 266.5, sku: "ok sku" },
      { packSize: -1, sellingPrice: 0, purchasePrice: "abc", sku: "!!", barcode: "1" },
      { packSize: 45, sellingPrice: 10, sku: "OK-SKU" },
    ],
  });
  assert.equal(res.status, 400);
  assert.deepEqual(res.data.errors, {
    name: "PRODUCT_NAME_REQUIRED",
    categoryId: "CATEGORY_REQUIRED",
    unit: "UNIT_INVALID",
    gstRate: "GST_RATE_INVALID",
    taxInclusive: "TAX_INCLUSIVE_INVALID",
    "variants.1.packSize": "PACK_SIZE_INVALID",
    "variants.1.sku": "SKU_INVALID",
    "variants.1.barcode": "BARCODE_INVALID",
    "variants.1.sellingPrice": "SELLING_PRICE_INVALID",
    "variants.1.purchasePrice": "PURCHASE_PRICE_INVALID",
    "variants.2.packSize": "VARIANT_DUPLICATE",
    "variants.2.sku": "VARIANT_DUPLICATE",
  });
  assert.equal((await s.post("/products", { name: "Test X", categoryId: ids.urea, variants: [] })).data.code, "VARIANTS_REQUIRED");
});

test("global catalog: banana, auto SKU, category/brand/supplier niyam", async () => {
  // Global product ke saath shop ki category / supplier nahi
  let res = await s.post("/products", { name: "Test Urea", categoryId: ids.bCat, variants: [{ packSize: 45, sellingPrice: 266.5 }] });
  assert.equal(res.data.code, "CATEGORY_INVALID");
  assert.equal(res.data.errors.categoryId, "CATEGORY_INVALID");
  res = await s.post("/products", { name: "Test Urea", categoryId: ids.urea, supplierId: ids.supA, variants: [{ packSize: 45, sellingPrice: 266.5 }] });
  assert.equal(res.data.code, "SUPPLIER_NOT_ALLOWED");

  const urea = await create(s, {
    name: "Test Urea Neem Coated",
    description: "46% Nitrogen",
    categoryId: ids.urea,
    brandId: ids.iffco,
    unit: "kg",
    gstRate: 5,
    variants: [
      { packSize: 45, sellingPrice: "266.50", purchasePrice: 240, barcode: "8901234560011" },
      { packSize: 5, name: "Chhota bag", sellingPrice: 45, sku: "test-urea-5" },
    ],
  });
  assert.equal(urea.isGlobal, true);
  assert.equal(urea.gstRate, 5);
  assert.equal(urea.taxInclusive, true);
  assert.equal(urea.variants[0].sku, "TESTUREANEEM-45KG", "SKU apne aap");
  assert.equal(urea.variants[0].name, "45 kg");
  assert.equal(urea.variants[1].sku, "TEST-UREA-5");
  assert.equal(urea.variants[1].name, "Chhota bag");
  assert.deepEqual(urea.priceRange, { min: 45, max: 266.5 });
  assert.equal(urea.brand.name, "Test Prod IFFCO");
  ids.urea45 = urea.variants[0].id;
  ids.urea5 = urea.variants[1].id;
  ids.ureaProduct = urea.id;

  // Global SKU/barcode kisi bhi product jaisa nahi
  res = await s.post("/products", { name: "Test Doosra", categoryId: ids.urea, variants: [{ packSize: 1, sellingPrice: 1, sku: "TEST-UREA-5" }] });
  assert.equal(res.status, 409);
  assert.equal(res.data.code, "SKU_TAKEN");
  assert.equal(res.data.errors["variants.0.sku"], "SKU_TAKEN");
  res = await s.post("/products", { name: "Test Doosra", categoryId: ids.urea, variants: [{ packSize: 1, sellingPrice: 1, barcode: "8901234560011" }] });
  assert.equal(res.data.code, "BARCODE_TAKEN");
});

test("shop products: shop admin apne banaye; global padhe; doosri shop ka nahi dikhe", async () => {
  // shopId bheja to bhi apni shop; shop ki supplier chalega, doosri shop ka nahi
  let res = await a.post("/products", { name: "Test Gaon Khad", categoryId: ids.khad, supplierId: ids.supB, variants: [{ packSize: 10, sellingPrice: 150 }] });
  assert.equal(res.data.code, "SUPPLIER_INVALID");
  res = await a.post("/products", { name: "Test Gaon Khad", categoryId: ids.bCat, variants: [{ packSize: 10, sellingPrice: 150 }] });
  assert.equal(res.data.code, "CATEGORY_INVALID", "doosri shop ki category nahi");

  const local = await create(a, {
    name: "Test Gaon Khad",
    categoryId: ids.khad,
    supplierId: ids.supA,
    unit: "bag",
    gstRate: 0,
    shopId: shopB.id,
    variants: [{ packSize: 1, sellingPrice: 150, purchasePrice: 120, sku: "GAON-1" }],
  });
  assert.equal(local.shopId, shopA.id);
  assert.equal(local.supplier.name, "Test Supplier A");
  ids.local = local.id;

  // Shop product SKU: global jaisa nahi; doosri shop jaisa chalega
  res = await a.post("/products", { name: "Test Copy", categoryId: ids.khad, variants: [{ packSize: 1, sellingPrice: 1, sku: "TEST-UREA-5" }] });
  assert.equal(res.data.code, "SKU_TAKEN");
  const bProd = await create(s, { name: "Test B Product", categoryId: ids.bCat, shopId: shopB.id, variants: [{ packSize: 1, sellingPrice: 99, sku: "GAON-1" }] });
  ids.bProd = bProd.id;

  res = await a.get("/products?search=test&limit=100");
  const seen = res.data.products.map((p) => p.id);
  assert.ok(seen.includes(ids.ureaProduct) && seen.includes(ids.local));
  assert.ok(!seen.includes(ids.bProd));
  assert.equal(res.data.products.find((p) => p.id === ids.ureaProduct).canEdit, false);
  assert.equal(res.data.products.find((p) => p.id === ids.ureaProduct).canSetShopPrice, true);

  assert.equal((await a.get(`/products/${ids.bProd}`)).status, 404);
  const ro = await a.patch(`/products/${ids.ureaProduct}`, { name: "Test Hack" });
  assert.equal(ro.status, 403);
  assert.equal(ro.data.code, "PRODUCT_READ_ONLY");
  assert.equal((await a.patch(`/products/${ids.ureaProduct}/status`, { status: "inactive" })).data.code, "PRODUCT_READ_ONLY");
});

test("shop ka apna daam (global product): sirf us shop ko; hatane par catalog daam", async () => {
  let res = await a.put(`/products/${ids.ureaProduct}/variants/${ids.urea45}/shop-price`, { sellingPrice: "275", purchasePrice: 245 });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const v45 = res.data.product.variants.find((v) => v.id === ids.urea45);
  assert.equal(v45.sellingPrice, 275);
  assert.equal(v45.catalogPrice.sellingPrice, 266.5);
  assert.equal(v45.hasShopPrice, true);

  // 5 kg "hamari shop mein nahi"
  res = await a.put(`/products/${ids.ureaProduct}/variants/${ids.urea5}/shop-price`, { isAvailable: false });
  assert.equal(res.data.product.variants.find((v) => v.id === ids.urea5).available, false);
  assert.deepEqual(res.data.product.priceRange, { min: 275, max: 275 }, "na milne wala variant range mein nahi");

  // Platform admin ko catalog daam hi
  res = await s.get(`/products/${ids.ureaProduct}`);
  assert.equal(res.data.product.variants.find((v) => v.id === ids.urea45).sellingPrice, 266.5);

  // Niyam
  assert.equal((await s.put(`/products/${ids.ureaProduct}/variants/${ids.urea45}/shop-price`, { sellingPrice: 1 })).data.code, "SHOP_PRICE_SHOP_ONLY");
  const lv = (await a.get(`/products/${ids.local}`)).data.product.variants[0].id;
  assert.equal((await a.put(`/products/${ids.local}/variants/${lv}/shop-price`, { sellingPrice: 1 })).data.code, "SHOP_PRICE_GLOBAL_ONLY");
  assert.equal((await a.put(`/products/${ids.ureaProduct}/variants/99999999/shop-price`, {})).data.code, "VARIANT_NOT_FOUND");
  assert.equal((await a.put(`/products/${ids.ureaProduct}/variants/${ids.urea45}/shop-price`, { sellingPrice: 0 })).data.code, "SELLING_PRICE_INVALID");

  res = await a.del(`/products/${ids.ureaProduct}/variants/${ids.urea45}/shop-price`);
  assert.equal(res.data.product.variants.find((v) => v.id === ids.urea45).sellingPrice, 266.5);
});

test("update: fields, variants sync (badlo / jodo / hatao), band karna", async () => {
  const before = (await s.get(`/products/${ids.ureaProduct}`)).data.product;
  let res = await s.patch(`/products/${ids.ureaProduct}`, {
    name: "Test Urea Neem",
    gstRate: 18,
    variants: [
      { id: ids.urea45, packSize: 45, sellingPrice: 270, purchasePrice: 240, sku: before.variants[0].sku, barcode: "8901234560011" },
      { packSize: 25, sellingPrice: 160 },
    ],
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const p = res.data.product;
  assert.equal(p.slug, "test-urea-neem");
  assert.equal(p.gstRate, 18);
  assert.deepEqual(p.variants.map((v) => v.packSize), [45, 25]);
  assert.equal(p.variants[0].id, ids.urea45, "id wala variant wahi raha");
  assert.equal(p.variants[0].sellingPrice, 270);
  assert.ok(!p.variants.some((v) => v.id === ids.urea5), "list mein nahi tha -> hata");

  res = await s.patch(`/products/${ids.ureaProduct}`, { variants: [{ id: 99999999, packSize: 1, sellingPrice: 1 }] });
  assert.equal(res.data.code, "VARIANT_NOT_FOUND");
  res = await s.patch(`/products/${ids.ureaProduct}`, { supplierId: ids.supA });
  assert.equal(res.data.code, "SUPPLIER_NOT_ALLOWED");
  assert.equal((await s.patch(`/products/${ids.ureaProduct}`, {})).data.code, "UPDATE_EMPTY");

  res = await a.patch(`/products/${ids.local}/status`, { status: "inactive" });
  assert.equal(res.data.product.status, "inactive");
  assert.equal((await a.del(`/products/${ids.local}`)).status, 404, "delete ka route nahi");
  await a.patch(`/products/${ids.local}/status`, { status: "active" });
});

test("list: khoj (naam/SKU/barcode), category (subcategories samet), brand, supplier, scope, sorting, pagination", async () => {
  let res = await s.get("/products?search=8901234560011");
  assert.deepEqual(res.data.products.map((p) => p.id), [ids.ureaProduct], "barcode se");
  res = await a.get("/products?search=gaon-1");
  assert.deepEqual(res.data.products.map((p) => p.id), [ids.local], "SKU se, sirf apni shop ka");

  res = await s.get(`/products?categoryId=${ids.khad}&limit=100`);
  const ids1 = res.data.products.map((p) => p.id);
  assert.ok(ids1.includes(ids.ureaProduct), "Khad chuna -> Urea (subcategory) ka product bhi");
  assert.ok(ids1.includes(ids.local));

  res = await s.get(`/products?brandId=${ids.iffco}`);
  assert.deepEqual(res.data.products.map((p) => p.id), [ids.ureaProduct]);
  res = await a.get(`/products?supplierId=${ids.supA}`);
  assert.deepEqual(res.data.products.map((p) => p.id), [ids.local]);
  res = await s.get("/products?scope=global&search=test&limit=100");
  assert.ok(res.data.products.every((p) => p.isGlobal));
  res = await s.get(`/products?scope=shop&shopId=${shopB.id}`);
  assert.deepEqual(res.data.products.map((p) => p.id), [ids.bProd]);

  res = await s.get("/products?search=test&sort=price_asc&limit=100");
  const mins = res.data.products.map((p) => p.priceRange?.min).filter((x) => x != null);
  assert.deepEqual(mins, [...mins].sort((x, y) => x - y), "daam badhte kram mein");
  res = await s.get("/products?search=test&sort=name_desc&limit=100");
  const names = res.data.products.map((p) => p.name);
  assert.deepEqual(names, [...names].sort((x, y) => y.localeCompare(x)));
  res = await s.get("/products?search=test&limit=1&page=2");
  assert.equal(res.data.products.length, 1);
  assert.ok(res.data.pagination.total >= 3);

  assert.equal((await s.get("/products?sort=pink")).data.code, "SORT_INVALID");
  assert.equal((await s.get("/products?categoryId=abc")).data.code, "CATEGORY_INVALID");
});

test("images: upload, mukhya, hatana, seema; category/brand delete products hon to nahi", async () => {
  const upload = async (cookie, id, meta = {}) => {
    const form = new FormData();
    for (const [k, val] of Object.entries(meta)) form.append(k, val);
    form.append("image", new Blob([PNG]), "p.png");
    const r = await fetch(`${srv.base}/products/${id}/images`, { method: "POST", headers: { cookie }, body: form });
    return { status: r.status, data: await r.json() };
  };
  await upload(a.cookie, ids.local);
  let res = await upload(a.cookie, ids.local);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const [first, second] = res.data.product.images;
  assert.equal((await fetch(first.url)).status, 200);
  assert.equal((await upload(a.cookie, ids.ureaProduct)).data.code, "PRODUCT_READ_ONLY");
  // Bina jaankari: alt = product ka naam, license = kisne daali
  assert.ok(first.altText);
  assert.equal(first.license, "Uploaded by shop");
  assert.equal(first.source, null);
  assert.equal(first.generated, false);
  // Photo filter: upload ke baad "has" mein, "missing" mein nahi
  const listIds = async (photo) => (await a.get(`/products?photo=${photo}&limit=100`)).data.products.map((p) => p.id);
  assert.ok((await listIds("has")).includes(ids.local));
  assert.ok(!(await listIds("missing")).includes(ids.local));
  assert.equal((await a.get("/products?photo=blue")).data.code, "PHOTO_FILTER_INVALID");

  // Jaankari ke saath upload; galat source mana (file save hi nahi hoti)
  assert.equal((await upload(a.cookie, ids.local, { source: "javascript:alert(1)" })).data.code, "IMAGE_SOURCE_INVALID");
  res = await upload(a.cookie, ids.local, { altText: "Bag front", source: "https://example.com/bag", license: "Own photo" });
  const third = res.data.product.images.at(-1);
  assert.deepEqual([third.altText, third.source, third.license], ["Bag front", "https://example.com/bag", "Own photo"]);
  // Badalna: sirf bheje gaye field; khaali license -> wapas "Uploaded by shop"
  res = await a.patch(`/products/${ids.local}/images/${third.id}`, { license: "", altText: "Bag back" });
  const edited = res.data.product.images.find((i) => i.id === third.id);
  assert.deepEqual([edited.altText, edited.source, edited.license], ["Bag back", "https://example.com/bag", "Uploaded by shop"]);
  assert.equal((await a.patch(`/products/${ids.local}/images/${third.id}`, {})).data.code, "NOTHING_TO_UPDATE");
  assert.equal((await a.patch(`/products/${ids.ureaProduct}/images/${third.id}`, { altText: "x" })).data.code, "PRODUCT_READ_ONLY");
  await a.del(`/products/${ids.local}/images/${third.id}`);

  res = await a.patch(`/products/${ids.local}/images/${second.id}/primary`);
  assert.deepEqual(res.data.product.images.map((i) => i.id), [second.id, first.id]);
  res = await a.del(`/products/${ids.local}/images/${first.id}`);
  assert.deepEqual(res.data.product.images.map((i) => i.id), [second.id]);
  assert.equal((await fetch(first.url)).status, 404, "file bhi hati");
  for (let i = 0; i < 5; i++) await upload(a.cookie, ids.local);
  assert.equal((await upload(a.cookie, ids.local)).data.code, "IMAGE_LIMIT");

  res = await s.del(`/categories/${ids.urea}`);
  assert.equal(res.data.code, "CATEGORY_HAS_PRODUCTS");
  res = await s.del(`/brands/${ids.iffco}`);
  assert.equal(res.data.code, "BRAND_HAS_PRODUCTS");
});
