// Shop Management (/api/shops) - asli server + asli database.
// Logo local storage mein (STORAGE_DRIVER=local), Cloudinary account mein test files nahi jaati.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { DOMAIN, cleanup, startServer, sequelize, Shop, OtpCode, createUserWithRole, createOtp } from "./helpers.js";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64"
);

let srv;
let api;
let login;
let superCookie;
let shopA; // SHOP_ADMIN ki shop
let shopB; // doosri shop

const VALID = {
  name: "Test Shop Kisan Kendra",
  ownerName: "Ramesh Kulkarni",
  phone: "98220 45190",
  email: "Kendra@Example.com",
  address: "Market Yard, Gate 2",
  city: "Pune",
  state: "Maharashtra",
  pincode: "411037",
  gstNumber: "29testa1234t1z5",
};

before(async () => {
  await cleanup();
  srv = await startServer(5092, { STORAGE_DRIVER: "local", UPLOAD_MAX_IMAGE_MB: "1" });
  ({ api, login } = srv);
  shopA = await Shop.create({ name: "Test Shop A", slug: "test-shop-a", city: "Nashik" });
  shopB = await Shop.create({ name: "Test Shop B", slug: "test-shop-b", city: "Satara" });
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
  del: (path) => api(path, { method: "DELETE", cookie }),
});

const uploadLogo = async (cookie, shopId, buffer, name = "logo.png") => {
  const form = new FormData();
  if (buffer) form.append("logo", new Blob([buffer]), name);
  const res = await fetch(`${srv.base}/shops/${shopId}/logo`, { method: "POST", headers: { cookie }, body: form });
  return { status: res.status, data: await res.json() };
};

test("bina login 401; CUSTOMER aur DELIVERY_PARTNER ko shops nahi (403)", async () => {
  assert.equal((await api("/shops")).status, 401);
  const cust = as((await login(`cust${DOMAIN}`)).cookie);
  assert.equal((await cust.get("/shops")).status, 403);

  await createUserWithRole(`dp${DOMAIN}`, "DELIVERY_PARTNER", shopA.id);
  const dp = as((await login(`dp${DOMAIN}`)).cookie);
  assert.equal((await dp.get(`/shops/${shopA.id}`)).status, 403);
});

test("SUPER_ADMIN: shop banana - validation, saaf values, apne aap slug, GST/slug dohraav", async () => {
  const s = as(superCookie);

  let res = await s.post("/shops", {});
  assert.equal(res.status, 400);
  assert.deepEqual(res.data.errors, {
    name: "SHOP_NAME_REQUIRED",
    ownerName: "OWNER_NAME_REQUIRED",
    phone: "PHONE_REQUIRED",
    address: "ADDRESS_REQUIRED",
    city: "CITY_REQUIRED",
    state: "STATE_REQUIRED",
    pincode: "PINCODE_REQUIRED",
  });

  res = await s.post("/shops", { ...VALID, phone: "123", email: "galat", pincode: "011037", gstNumber: "ABC" });
  assert.deepEqual(res.data.errors, {
    phone: "PHONE_INVALID",
    email: "EMAIL_INVALID",
    pincode: "PINCODE_INVALID",
    gstNumber: "GST_INVALID",
  });

  res = await s.post("/shops", VALID);
  assert.equal(res.status, 201, JSON.stringify(res.data));
  const shop = res.data.shop;
  assert.equal(shop.slug, "test-shop-kisan-kendra");
  assert.equal(shop.phone, "+919822045190");
  assert.equal(shop.email, "kendra@example.com");
  assert.equal(shop.gstNumber, "29TESTA1234T1Z5");
  assert.equal(shop.status, "active");
  assert.deepEqual(shop.team, []);

  res = await s.post("/shops", { ...VALID, name: "Test Shop Doosri" });
  assert.equal(res.status, 409);
  assert.equal(res.data.code, "GST_TAKEN");

  // Same naam -> slug -2
  res = await s.post("/shops", { ...VALID, gstNumber: "" });
  assert.equal(res.status, 201);
  assert.equal(res.data.shop.slug, "test-shop-kisan-kendra-2");
  assert.equal(res.data.shop.gstNumber, null);

  res = await s.post("/shops", { ...VALID, gstNumber: "", slug: "test-shop-a" });
  assert.equal(res.data.code, "SLUG_TAKEN");
  res = await s.post("/shops", { ...VALID, gstNumber: "", slug: "Galat Slug!" });
  assert.equal(res.data.code, "SLUG_INVALID");
});

test("list: search, status filter, pagination, team/customer ginti", async () => {
  const s = as(superCookie);
  await createUserWithRole(`teamA${DOMAIN}`, "SHOP_ADMIN", shopA.id);
  await createUserWithRole(`custA${DOMAIN}`, "CUSTOMER", shopA.id);

  let res = await s.get("/shops?search=test%20shop&limit=2&page=1");
  assert.equal(res.status, 200);
  assert.equal(res.data.shops.length, 2);
  assert.ok(res.data.pagination.total >= 3);

  res = await s.get("/shops?search=nashik");
  const a = res.data.shops.find((x) => x.id === shopA.id);
  assert.ok(a, "city se khoj");
  assert.ok(a.teamCount >= 1);
  assert.equal(a.customerCount, 1);

  assert.equal((await s.get("/shops?status=pink")).data.code, "STATUS_INVALID");
  assert.equal((await s.get("/shops/abc")).data.code, "INVALID_ID");
  assert.equal((await s.get("/shops/99999999")).data.code, "SHOP_NOT_FOUND");
});

test("update: thoda-thoda badlo, optional khaali kar sakte, zaroori nahi", async () => {
  const s = as(superCookie);
  let res = await s.patch(`/shops/${shopB.id}`, { ownerName: "Anil Jadhav", email: "b@example.com", pincode: "415001" });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.shop.ownerName, "Anil Jadhav");

  res = await s.patch(`/shops/${shopB.id}`, { email: "" });
  assert.equal(res.data.shop.email, null);

  res = await s.patch(`/shops/${shopB.id}`, { city: "" });
  assert.equal(res.data.code, "CITY_REQUIRED");
  res = await s.patch(`/shops/${shopB.id}`, {});
  assert.equal(res.data.code, "UPDATE_EMPTY");
  res = await s.patch(`/shops/${shopB.id}`, { slug: "test-shop-b-satara" });
  assert.equal(res.data.shop.slug, "test-shop-b-satara");
});

test("SHOP_ADMIN: sirf apni shop dekhe/badle; slug, status, nayi shop nahi", async () => {
  await createUserWithRole(`adminA${DOMAIN}`, "SHOP_ADMIN", shopA.id);
  const a = as((await login(`adminA${DOMAIN}`)).cookie);

  const list = await a.get("/shops");
  assert.equal(list.status, 200);
  assert.deepEqual(list.data.shops.map((x) => x.id), [shopA.id]);

  assert.equal((await a.get(`/shops/${shopB.id}`)).status, 404);
  assert.equal((await a.patch(`/shops/${shopB.id}`, { ownerName: "Hack" })).status, 404);

  const own = await a.patch(`/shops/${shopA.id}`, { ownerName: "Sunil Pawar", phone: "9876543210" });
  assert.equal(own.status, 200);
  assert.equal(own.data.shop.phone, "+919876543210");

  assert.equal((await a.patch(`/shops/${shopA.id}`, { slug: "test-shop-a-new" })).data.code, "PLATFORM_ONLY");
  assert.equal((await a.patch(`/shops/${shopA.id}/status`, { status: "inactive" })).status, 403);
  assert.equal((await a.post("/shops", VALID)).status, 403);

  // Team: admin dikhte hain (role ki shop.update permission se)
  const detail = await a.get(`/shops/${shopA.id}`);
  assert.ok(detail.data.shop.team.some((m) => m.email === `admina${DOMAIN}` && m.isAdmin));
  assert.ok(detail.data.shop.adminCount >= 1);
});

test("shop band: staff ka session ruke + login nahi; customer chalta rahe; dobara chalu", async () => {
  const shop = await Shop.create({ name: "Test Shop Band", slug: "test-shop-band" });
  await createUserWithRole(`staff${DOMAIN}`, "SHOP_ADMIN", shop.id);
  await createUserWithRole(`buyer${DOMAIN}`, "CUSTOMER", shop.id);
  const staff = await login(`staff${DOMAIN}`);
  const buyer = await login(`buyer${DOMAIN}`);
  const s = as(superCookie);

  let res = await s.patch(`/shops/${shop.id}/status`, { status: "inactive" });
  assert.equal(res.status, 200);
  assert.equal(res.data.shop.status, "inactive");

  res = await api("/auth/me", { cookie: staff.cookie });
  assert.equal(res.status, 403);
  assert.equal(res.data.code, "SHOP_INACTIVE");
  assert.equal((await api("/auth/me", { cookie: buyer.cookie })).status, 200, "customer par asar nahi");

  await OtpCode.destroy({ where: { identifier: `staff${DOMAIN}` } });
  const { code } = await createOtp({ identifier: `staff${DOMAIN}`, channel: "email" });
  res = await api("/auth/otp/verify", { method: "POST", body: { identifier: `staff${DOMAIN}`, code } });
  assert.equal(res.status, 403);
  assert.equal(res.data.code, "SHOP_INACTIVE");

  await s.patch(`/shops/${shop.id}/status`, { status: "active" });
  assert.equal((await api("/auth/me", { cookie: staff.cookie })).status, 200);
});

test("logo: upload, serve, badalna (purana hate), galat file, bada file, hatana", async () => {
  const s = as(superCookie);

  let res = await uploadLogo(superCookie, shopB.id, null);
  assert.equal(res.data.code, "FILE_REQUIRED");

  res = await uploadLogo(superCookie, shopB.id, Buffer.from("<svg onload=alert(1)>"), "logo.png");
  assert.equal(res.data.code, "FILE_TYPE_INVALID", "naam .png par bharosa nahi");

  const big = Buffer.concat([PNG, Buffer.alloc(1.2 * 1024 * 1024)]);
  res = await uploadLogo(superCookie, shopB.id, big);
  assert.equal(res.data.code, "FILE_TOO_LARGE");
  assert.equal(res.data.params.mb, 1);

  res = await uploadLogo(superCookie, shopB.id, PNG);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const first = res.data.shop.logoUrl;
  assert.match(first, /\/uploads\/shops\/logos\/.+\.png$/);
  const img = await fetch(first);
  assert.equal(img.status, 200);
  assert.match(img.headers.get("content-type"), /image\/png/);

  res = await uploadLogo(superCookie, shopB.id, PNG);
  assert.notEqual(res.data.shop.logoUrl, first);
  assert.equal((await fetch(first)).status, 404, "purana logo hat gaya");

  // SHOP_ADMIN doosri shop ka logo nahi badal sakta
  await createUserWithRole(`adminLogo${DOMAIN}`, "SHOP_ADMIN", shopA.id);
  const other = await login(`adminLogo${DOMAIN}`);
  assert.equal((await uploadLogo(other.cookie, shopB.id, PNG)).status, 404);

  const current = res.data.shop.logoUrl;
  res = await s.del(`/shops/${shopB.id}/logo`);
  assert.equal(res.data.shop.logoUrl, null);
  assert.equal((await fetch(current)).status, 404);

  // uploads/ ke bahar ki file nahi khulti
  assert.equal((await fetch(`${srv.base.replace("/api", "")}/uploads/../.env`)).status, 404);
});
