// Customer Reviews & Ratings (/api/reviews) - asli server + asli database.
// Sirf poore hue order par review, ek khareed = ek review (dohraav + ek saath kai click), tasveerein,
// badalna / mitana (sirf apna), product page (average, ginti, filters, sorting, pages), shop admin ka jawab,
// super admin ka chhupana, pahunch (authorization), suchnayein.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DOMAIN, cleanup, startServer, sequelize, Shop, Category, createUserWithRole } from "./helpers.js";
import { Product, ProductVariant } from "../src/modules/products/models/index.js";
import { StockItem } from "../src/modules/inventory/models/index.js";
import { ProductReview, ReviewImage } from "../src/modules/reviews/models/index.js";
import { Notification } from "../src/modules/notifications/models/index.js";

const PORT = 5074;
const ENV = { NOTIFY_CONSOLE_QUIET: "true", NOTIFY_RETRY: "off", PAYMENT_GATEWAY: "mock", STORAGE_DRIVER: "local" }; // test images Cloudinary par nahi
Object.assign(process.env, { STORAGE_DRIVER: "local" }); // safai (removeFile) isi process mein
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");
const REVIEW_DIR = path.resolve("uploads", "reviews");
const fileCount = () => (fs.existsSync(REVIEW_DIR) ? fs.readdirSync(REVIEW_DIR).length : 0);

let srv;
let api;
let shopA;
let shopB;
const u = {};
const ids = {};
let seq = 0;
const rid = () => `test-review-${Date.now()}-${++seq}`;
const as = (cookie) => ({
  cookie,
  get: (p) => api(p, { cookie }),
  post: (p, body) => api(p, { method: "POST", cookie, body }),
  put: (p, body) => api(p, { method: "PUT", cookie, body }),
  patch: (p, body) => api(p, { method: "PATCH", cookie, body }),
  del: (p) => api(p, { method: "DELETE", cookie }),
});
/** Multipart (tasveer ke saath) */
const send = async (who, method, p, fields = {}, images = []) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) if (v !== undefined) form.append(k, String(v));
  for (const [i, buf] of images.entries()) form.append("images", new Blob([buf]), `img-${i}.png`);
  const res = await fetch(`${srv.base}${p}`, { method, headers: { cookie: who.cookie }, body: form });
  return { status: res.status, data: await res.json() };
};
const address = { name: "Ramesh Patil", phone: "9800000201", address: "Gangapur", city: "Nashik", state: "Maharashtra", pincode: "422013" };
/** Order do; finish = true -> CONFIRMED -> READY -> DELIVERED (pickup) */
const buy = async (who, items, finish = true) => {
  for (const [variantId, quantity] of items) await who.post("/cart/items", { variantId, quantity });
  const res = await who.post("/orders", { requestId: rid(), fulfillment: "pickup", billingAddress: address });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  const order = res.data.order;
  if (finish) for (const status of ["CONFIRMED", "READY", "DELIVERED"]) assert.equal((await u.a.post(`/orders/${order.id}/status`, { status })).status, 200);
  return order;
};

before(async () => {
  await cleanup();
  srv = await startServer(PORT, ENV);
  api = srv.api;
  shopA = await Shop.create({ name: "Test Shop Review A", slug: "test-shop-review-a" });
  shopB = await Shop.create({ name: "Test Shop Review B", slug: "test-shop-review-b" });
  const cat = await Category.create({ name: "Test Review Cat", slug: "test-review-cat" });
  for (const [k, name, price] of [["dap", "Test Review DAP", 1350], ["urea", "Test Review Urea", 270]]) {
    const p = await Product.create({ name, slug: `test-review-${k}`, categoryId: cat.id, unit: "kg", gstRate: 5, shopId: shopA.id });
    ids[k] = p.id;
    ids[`${k}V`] = (await ProductVariant.create({ productId: p.id, shopId: shopA.id, packSize: 50, sku: `TESTREV-${k}`, sellingPrice: price })).id;
    await StockItem.create({ shopId: shopA.id, productId: p.id, variantId: ids[`${k}V`], quantity: 500 });
  }
  await createUserWithRole(`rcust${DOMAIN}`, "CUSTOMER", shopA.id, { name: "Ramesh Patil" });
  await createUserWithRole(`rcust2${DOMAIN}`, "CUSTOMER", shopA.id, { name: "Suresh Jadhav" });
  await createUserWithRole(`rcust3${DOMAIN}`, "CUSTOMER", shopA.id, { name: "Ganesh" });
  await createUserWithRole(`radmin${DOMAIN}`, "SHOP_ADMIN", shopA.id, { name: "Shop A Admin" });
  await createUserWithRole(`radminb${DOMAIN}`, "SHOP_ADMIN", shopB.id, { name: "Shop B Admin" });
  await createUserWithRole(`rsuper${DOMAIN}`, "SUPER_ADMIN", null, { name: "Super" });
  await createUserWithRole(`rdp${DOMAIN}`, "DELIVERY_PARTNER", shopA.id, { name: "DP" });
  for (const [k, email] of [["c", "rcust"], ["c2", "rcust2"], ["c3", "rcust3"], ["a", "radmin"], ["b", "radminb"], ["s", "rsuper"], ["dp", "rdp"]]) {
    const { cookie, user } = await srv.login(`${email}${DOMAIN}`);
    u[k] = as(cookie);
    ids[k] = user.id;
  }
  ids.o1 = (await buy(u.c, [[ids.dapV, 1], [ids.ureaV, 2]])).id; // poora
  ids.o2 = (await buy(u.c, [[ids.dapV, 1]])).id; // poora (doosri khareed, wahi product)
  ids.pending = (await buy(u.c, [[ids.dapV, 1]], false)).id; // abhi poora nahi
  ids.o3 = (await buy(u.c2, [[ids.dapV, 2]])).id;
});

after(async () => {
  srv?.stop();
  await cleanup();
  await sequelize.close();
});

test("eligible: sirf poore hue order ke product, har order + product ek baar; partner / admin nahi likh sakte", async () => {
  const res = await u.c.get("/reviews/eligible");
  assert.equal(res.status, 200);
  const list = res.data.purchases.map((p) => `${p.orderId}:${p.productId}`).sort();
  assert.deepEqual(list, [`${ids.o1}:${ids.dap}`, `${ids.o1}:${ids.urea}`, `${ids.o2}:${ids.dap}`].sort());
  assert.equal((await u.c.get(`/reviews/eligible?productId=${ids.urea}`)).data.purchases.length, 1);
  assert.equal((await u.dp.get("/reviews/eligible")).status, 403);
  assert.equal((await send(u.a, "POST", "/reviews", { orderId: ids.o1, productId: ids.dap, rating: 5 })).status, 403);
  assert.equal((await api("/reviews/eligible")).status, 401);
});

test("likhna: validation; poora order zaroori; doosre ka order nahi; tasveer ke saath; dohraav (ek saath bhi) nahi", async () => {
  const filesBefore = fileCount();
  let res = await send(u.c, "POST", "/reviews", { orderId: ids.o1, productId: ids.dap });
  assert.deepEqual([res.status, res.data.errors.rating], [400, "RATING_REQUIRED"]);
  res = await send(u.c, "POST", "/reviews", { orderId: ids.o1, productId: ids.dap, rating: 6 });
  assert.equal(res.data.errors.rating, "RATING_INVALID");
  res = await send(u.c, "POST", "/reviews", { orderId: ids.o1, productId: ids.dap, rating: 4, comment: "x".repeat(2001) });
  assert.equal(res.data.errors.comment, "REVIEW_COMMENT_TOO_LONG");
  res = await send(u.c, "POST", "/reviews", { orderId: ids.pending, productId: ids.dap, rating: 4 });
  assert.deepEqual([res.status, res.data.code], [409, "REVIEW_ORDER_NOT_COMPLETED"]);
  res = await send(u.c, "POST", "/reviews", { orderId: ids.o3, productId: ids.dap, rating: 4 }); // Suresh ka order
  assert.deepEqual([res.status, res.data.code], [404, "REVIEW_ORDER_NOT_FOUND"]);
  res = await send(u.c, "POST", "/reviews", { orderId: ids.o2, productId: ids.urea, rating: 4 }); // o2 mein urea nahi
  assert.deepEqual([res.status, res.data.code], [409, "REVIEW_PRODUCT_NOT_IN_ORDER"]);
  res = await send(u.c, "POST", "/reviews", { orderId: ids.o1, productId: ids.dap, rating: 4 }, [PNG, PNG, PNG, PNG]);
  assert.equal(res.data.code, "FILE_TOO_MANY");
  res = await send(u.c, "POST", "/reviews", { orderId: ids.o1, productId: ids.dap, rating: 4 }, [Buffer.from("not an image")]);
  assert.equal(res.data.code, "FILE_TYPE_INVALID");

  res = await send(u.c, "POST", "/reviews", { orderId: ids.o1, productId: ids.dap, rating: 4, title: "Achha khad", comment: "Fasal mein fark dikha." }, [PNG, PNG]);
  assert.equal(res.status, 201, JSON.stringify(res.data));
  const r = res.data.review;
  assert.deepEqual([r.rating, r.title, r.status, r.images.length, r.shop.id, r.order.id, r.variantName], [4, "Achha khad", "PUBLISHED", 2, shopA.id, ids.o1, "50 kg"]);
  ids.r1 = r.id;
  ids.r1Images = r.images.map((i) => i.id);
  assert.match(r.images[0].url, /reviews/);

  // Wahi khareed dobara -> 409; ek saath 3 click (o2) -> ek hi
  res = await send(u.c, "POST", "/reviews", { orderId: ids.o1, productId: ids.dap, rating: 2 });
  assert.deepEqual([res.status, res.data.code], [409, "REVIEW_ALREADY_EXISTS"]);
  const results = await Promise.all([1, 2, 3].map(() => send(u.c, "POST", "/reviews", { orderId: ids.o2, productId: ids.dap, rating: 5, comment: "Doosri baar bhi theek" }, [PNG])));
  assert.deepEqual(results.map((x) => x.status).sort(), [201, 409, 409]);
  assert.equal(await ProductReview.count({ where: { orderId: ids.o2 } }), 1);
  assert.equal(await ReviewImage.count({ where: { reviewId: results.find((x) => x.status === 201).data.review.id } }), 1);
  ids.r2 = results.find((x) => x.status === 201).data.review.id;
  // Haare hue clicks ki files nahi bachi: disk par sirf saved rows ki files
  assert.equal(fileCount() - filesBefore, await ReviewImage.count({ where: { reviewId: [ids.r1, ids.r2] } }));

  // Eligible se nikal gaye; shop admin ko suchna
  assert.deepEqual((await u.c.get("/reviews/eligible")).data.purchases.map((p) => p.productId), [ids.urea]);
  const note = await Notification.findOne({ where: { userId: ids.a, type: "review.new", dedupeKey: `review:${ids.r1}:new:${ids.a}` } });
  assert.match(note.content.en.title, /New 4★ review: Test Review DAP/);
  assert.equal(await Notification.count({ where: { userId: ids.b, type: "review.new" } }), 0);

  res = await send(u.c2, "POST", "/reviews", { orderId: ids.o3, productId: ids.dap, rating: 1, comment: "Bekar, paisa barbaad" });
  assert.equal(res.status, 201);
  ids.r3 = res.data.review.id;
});

test("product page: average + ginti + baant, filters, sorting, pages; naam chhota; mine", async () => {
  let res = await u.c3.get(`/reviews/products/${ids.dap}`);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.deepEqual(res.data.summary, { average: 3.3, count: 3, distribution: { 5: 1, 4: 1, 3: 0, 2: 0, 1: 1 } });
  assert.deepEqual(res.data.reviews.map((r) => r.id), [ids.r3, ids.r2, ids.r1]); // nayi pehle
  const first = res.data.reviews.find((r) => r.id === ids.r1);
  assert.deepEqual([first.author, first.mine, first.verifiedPurchase, first.status], ["Ramesh P.", false, true, undefined]);
  res = await u.c.get(`/reviews/products/${ids.dap}`);
  assert.equal(res.data.reviews.find((r) => r.id === ids.r1).author, "Ramesh Patil"); // apna poora naam
  assert.equal(res.data.reviews.find((r) => r.id === ids.r1).mine, true);

  assert.deepEqual((await u.c3.get(`/reviews/products/${ids.dap}?sort=lowest`)).data.reviews.map((r) => r.rating), [1, 4, 5]);
  assert.deepEqual((await u.c3.get(`/reviews/products/${ids.dap}?sort=highest`)).data.reviews.map((r) => r.rating), [5, 4, 1]);
  assert.deepEqual((await u.c3.get(`/reviews/products/${ids.dap}?rating=1`)).data.reviews.map((r) => r.id), [ids.r3]);
  assert.deepEqual((await u.c3.get(`/reviews/products/${ids.dap}?withImages=true&sort=oldest`)).data.reviews.map((r) => r.id), [ids.r1, ids.r2]);
  res = await u.c3.get(`/reviews/products/${ids.dap}?limit=2&page=2`);
  assert.deepEqual([res.data.reviews.length, res.data.pagination.total, res.data.pagination.pages], [1, 3, 2]);
  assert.equal((await u.c3.get(`/reviews/products/${ids.dap}?sort=best`)).data.errors.sort, "SORT_INVALID");
  assert.equal((await u.c3.get(`/reviews/products/${ids.dap}?rating=0`)).data.errors.rating, "RATING_INVALID");
  assert.equal((await u.c3.get("/reviews/products/99999999")).status, 404);

  // Customer ka product page (cart module): card + vivaran; doosri shop mein nahi
  res = await u.c3.get(`/cart/catalog/${ids.dap}?shopId=${shopA.id}`);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.deepEqual([res.data.product.name, res.data.product.variants.length, res.data.product.images], ["Test Review DAP", 1, []]);
  assert.equal((await u.c3.get(`/cart/catalog/${ids.dap}?shopId=${shopB.id}`)).data.code, "PRODUCT_NOT_FOUND");
  res = await u.c3.get(`/reviews/summary?productIds=${ids.dap},${ids.urea}`);
  assert.deepEqual(res.data.summaries, { [ids.dap]: { average: 3.3, count: 3 } }); // urea ka koi review nahi
  assert.equal((await u.c3.get("/reviews/summary?productIds=abc")).data.errors.productIds, "INVALID_ID");
});

test("badalna / mitana: sirf apna; tasveer hatao + jodo (max 3); mitane par file bhi", async () => {
  assert.equal((await send(u.c2, "PATCH", `/reviews/${ids.r1}`, { rating: 1 })).status, 404); // doosre ka
  let res = await send(u.c, "PATCH", `/reviews/${ids.r1}`, { rating: 5, comment: "Doosre hafte aur achha", removeImageIds: String(ids.r1Images[0]) }, [PNG]);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const r = res.data.review;
  assert.deepEqual([r.rating, r.comment, r.title, r.images.length], [5, "Doosre hafte aur achha", "Achha khad", 2]);
  assert.ok(r.editedAt);
  assert.ok(!r.images.some((i) => i.id === ids.r1Images[0]));
  res = await send(u.c, "PATCH", `/reviews/${ids.r1}`, {}, [PNG, PNG]);
  assert.deepEqual([res.status, res.data.code], [400, "REVIEW_IMAGE_LIMIT"]);
  res = await send(u.c, "PATCH", `/reviews/${ids.r1}`, { removeImageIds: "99999" });
  assert.equal(res.data.errors.removeImageIds, "REVIEW_IMAGE_NOT_FOUND");
  res = await send(u.c, "PATCH", `/reviews/${ids.r1}`, { rating: "abc" });
  assert.equal(res.data.errors.rating, "RATING_INVALID");
  assert.equal((await u.c3.get(`/reviews/summary?productIds=${ids.dap}`)).data.summaries[ids.dap].average, 3.7);

  // Mitana: doosra nahi; apna -> row + files gaye, phir se likh sakta hai (eligible wapas)
  assert.equal((await u.c2.del(`/reviews/${ids.r2}`)).status, 404);
  const before = fileCount();
  res = await u.c.del(`/reviews/${ids.r2}`);
  assert.deepEqual([res.status, res.data.deleted], [200, true]);
  assert.equal(fileCount(), before - 1);
  assert.equal(await ProductReview.count({ where: { id: ids.r2 } }), 0);
  assert.ok((await u.c.get("/reviews/eligible")).data.purchases.some((p) => p.orderId === ids.o2));
  res = await u.c.get("/reviews/mine");
  assert.deepEqual(res.data.reviews.map((x) => x.id), [ids.r1]);
});

test("shop admin: apni shop ke reviews, filters, jawab (customer ko suchna), jawab hatana; doosri shop nahi", async () => {
  assert.equal((await u.c.get("/reviews")).status, 403);
  let res = await u.a.get("/reviews");
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.deepEqual(res.data.stats, { total: 2, average: 3, unreplied: 2, hidden: 0 });
  assert.deepEqual(res.data.reviews.map((r) => [r.id, r.customer.name, r.product.name]), [
    [ids.r3, "Suresh Jadhav", "Test Review DAP"],
    [ids.r1, "Ramesh Patil", "Test Review DAP"],
  ]);
  assert.equal((await u.a.get("/reviews?rating=1")).data.reviews.length, 1);
  assert.equal((await u.a.get("/reviews?search=bekar")).data.reviews[0].id, ids.r3);
  assert.equal((await u.a.get("/reviews?search=Ramesh")).data.reviews[0].id, ids.r1);
  assert.equal((await u.b.get("/reviews")).data.reviews.length, 0);

  assert.equal((await u.b.put(`/reviews/${ids.r1}/reply`, { reply: "Dhanyavaad" })).status, 404);
  res = await u.a.put(`/reviews/${ids.r1}/reply`, { reply: "" });
  assert.equal(res.data.errors.reply, "REPLY_REQUIRED");
  res = await u.a.put(`/reviews/${ids.r1}/reply`, { reply: "Dhanyavaad Ramesh ji!" });
  assert.equal(res.status, 200);
  assert.deepEqual([res.data.review.reply.text, res.data.review.reply.by.name], ["Dhanyavaad Ramesh ji!", "Shop A Admin"]);
  await u.a.put(`/reviews/${ids.r1}/reply`, { reply: "Dhanyavaad Ramesh ji! Phir aaiye." }); // badla -> dobara suchna nahi
  assert.equal(await Notification.count({ where: { userId: ids.c, type: "review.reply" } }), 1);
  assert.deepEqual((await u.a.get("/reviews?replied=no")).data.reviews.map((r) => r.id), [ids.r3]);
  assert.deepEqual((await u.a.get("/reviews?sort=unreplied")).data.reviews.map((r) => r.id), [ids.r3, ids.r1]);
  // Product page par jawab dikhe
  const pub = (await u.c3.get(`/reviews/products/${ids.dap}`)).data.reviews.find((r) => r.id === ids.r1);
  assert.deepEqual([pub.reply.text, pub.reply.shopName], ["Dhanyavaad Ramesh ji! Phir aaiye.", "Test Shop Review A"]);
  res = await u.a.del(`/reviews/${ids.r3}/reply`);
  assert.equal(res.data.review.reply, null);
});

test("super admin: chhupana (wajah zaroori) -> average se bahar, sirf likhne wale ko dikhe + suchna; wapas dikhana", async () => {
  assert.equal((await u.a.patch(`/reviews/${ids.r3}/moderation`, { status: "HIDDEN", reason: "ABUSIVE" })).status, 403);
  let res = await u.s.patch(`/reviews/${ids.r3}/moderation`, { status: "HIDDEN" });
  assert.equal(res.data.errors.reason, "HIDE_REASON_REQUIRED");
  res = await u.s.patch(`/reviews/${ids.r3}/moderation`, { status: "HIDDEN", reason: "RUDE" });
  assert.equal(res.data.errors.reason, "HIDE_REASON_INVALID");
  res = await u.s.patch(`/reviews/${ids.r3}/moderation`, { status: "HIDDEN", reason: "ABUSIVE", note: "Bhasha theek nahi" });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.deepEqual([res.data.review.status, res.data.review.hiddenReason, res.data.review.hiddenNote], ["HIDDEN", "ABUSIVE", "Bhasha theek nahi"]);
  assert.equal((await u.s.patch(`/reviews/${ids.r3}/moderation`, { status: "HIDDEN", reason: "SPAM" })).data.code, "REVIEW_ALREADY_HIDDEN");

  let page = await u.c3.get(`/reviews/products/${ids.dap}`);
  assert.deepEqual([page.data.summary.count, page.data.summary.average], [1, 5]);
  assert.ok(!page.data.reviews.some((r) => r.id === ids.r3));
  page = await u.c2.get(`/reviews/products/${ids.dap}`); // likhne wala dekhta hai, haalat ke saath
  const own = page.data.reviews.find((r) => r.id === ids.r3);
  assert.deepEqual([own.status, own.hiddenReason], ["HIDDEN", "ABUSIVE"]);
  const note = await Notification.findOne({ where: { userId: ids.c2, type: "review.hidden" } });
  assert.match(note.content.en.body, /abusive or offensive language/);
  assert.equal((await u.s.get(`/reviews?status=HIDDEN&shopId=${shopA.id}`)).data.reviews[0].id, ids.r3);
  assert.equal((await u.a.get("/reviews")).data.stats.hidden, 1);

  res = await u.s.patch(`/reviews/${ids.r3}/moderation`, { status: "PUBLISHED" });
  assert.deepEqual([res.data.review.status, res.data.review.hiddenReason], ["PUBLISHED", null]);
  assert.equal((await u.c3.get(`/reviews/summary?productIds=${ids.dap}`)).data.summaries[ids.dap].count, 2);
});
