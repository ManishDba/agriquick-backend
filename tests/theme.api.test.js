// Theme & App Settings (/api/theme) - asli server + asli database.
// Platform theme asli app setting hai: test pehle uski copy rakhta hai aur aakhir mein wapas lagata hai.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { DOMAIN, cleanup, startServer, sequelize, Shop, createUserWithRole } from "./helpers.js";
import AppSetting from "../src/modules/theme/models/appSetting.model.js";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64"
);

let srv;
let api;
let login;
let superCookie;
let adminCookie;
let shopA;
let shopB;
let savedPlatform; // asli platform theme (test ke baad wapas)

before(async () => {
  await cleanup();
  savedPlatform = await AppSetting.findByPk("theme.platform");
  await AppSetting.destroy({ where: { key: "theme.platform" } });

  srv = await startServer(5091, { STORAGE_DRIVER: "local" });
  ({ api, login } = srv);
  shopA = await Shop.create({ name: "Test Shop Theme A", slug: "test-shop-theme-a" });
  shopB = await Shop.create({ name: "Test Shop Theme B", slug: "test-shop-theme-b" });
  await createUserWithRole(`super${DOMAIN}`, "SUPER_ADMIN");
  await createUserWithRole(`admin${DOMAIN}`, "SHOP_ADMIN", shopA.id);
  superCookie = (await login(`super${DOMAIN}`)).cookie;
  adminCookie = (await login(`admin${DOMAIN}`)).cookie;
});

after(async () => {
  srv?.stop();
  // Test ki platform uploads hatao, phir asli theme wapas
  await api("/theme/platform", { method: "DELETE", cookie: superCookie }).catch(() => {});
  await AppSetting.destroy({ where: { key: "theme.platform" } });
  if (savedPlatform) await AppSetting.create(savedPlatform.get({ plain: true }));
  await cleanup();
  await sequelize.close();
});

const as = (cookie) => ({
  get: (path) => api(path, { cookie }),
  put: (path, body) => api(path, { method: "PUT", cookie, body }),
  del: (path) => api(path, { method: "DELETE", cookie }),
});

const upload = async (cookie, path, buffer = PNG) => {
  const form = new FormData();
  form.append("image", new Blob([buffer]), "img.png");
  const res = await fetch(`${srv.base}${path}`, { method: "POST", headers: { cookie }, body: form });
  return { status: res.status, data: await res.json() };
};

test("sabke liye dikhne wali theme (bina login); khaali ho to default ke liye khaali", async () => {
  const res = await api("/theme?shopId=none");
  assert.equal(res.status, 200);
  assert.deepEqual(res.data.theme, { brand: {}, banners: [] });
  assert.equal(res.data.shop, null);
});

test("pahunch: bina login 401; customer 403; shop admin ko platform theme nahi, doosri shop 404", async () => {
  assert.equal((await api("/theme/platform")).status, 401);
  const cust = as((await login(`cust${DOMAIN}`)).cookie);
  assert.equal((await cust.get("/theme/platform")).status, 403);
  assert.equal((await cust.get(`/theme/shops/${shopA.id}`)).status, 403);

  const a = as(adminCookie);
  assert.equal((await a.get("/theme/platform")).status, 403);
  assert.equal((await a.put("/theme/platform", { colors: { light: { primary: "#000000" } } })).status, 403);
  assert.equal((await a.get(`/theme/shops/${shopB.id}`)).status, 404);
  assert.equal((await a.put(`/theme/shops/${shopB.id}`, {})).status, 404);
  assert.equal((await a.get(`/theme/shops/${shopA.id}`)).status, 200);
});

test("platform theme: validation, save, aur sabko turant dikhe", async () => {
  const s = as(superCookie);
  let res = await s.put("/theme/platform", {
    colors: { light: { primary: "green" }, dark: { accent: "#12345" } },
    typography: { heading: "comic-sans" },
    radius: { base: 99, card: "x" },
    layout: { density: "tiny" },
    defaultMode: "pink",
    brand: { name: "A" },
  });
  assert.equal(res.status, 400);
  assert.deepEqual(res.data.errors, {
    "brand.name": "BRAND_NAME_INVALID",
    "colors.light.primary": "COLOR_INVALID",
    "colors.dark.accent": "COLOR_INVALID",
    "typography.heading": "FONT_INVALID",
    "radius.base": "RADIUS_INVALID",
    "radius.card": "RADIUS_INVALID",
    "layout.density": "LAYOUT_INVALID",
    defaultMode: "THEME_INVALID",
  });

  res = await s.put("/theme/platform", {
    brand: { name: "Kisan Mart", tagline: "Sasta aur bharosemand" },
    colors: { light: { primary: "#1E40AF", secondary: "", accent: "#F59E0B" } },
    typography: { heading: "poppins", body: "mukta" },
    radius: { base: 12, card: 20 },
    layout: { density: "compact", sidebar: "light", contentWidth: "wide" },
    defaultMode: "dark",
    hacker: { x: 1 }, // anjaan field hat jaati hai
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const saved = res.data.theme;
  assert.equal(saved.colors.light.primary, "#1e40af");
  assert.equal(saved.colors.light.secondary, undefined, "khaali = default");
  assert.equal(saved.hacker, undefined);

  const pub = await api("/theme?shopId=none");
  assert.equal(pub.data.theme.brand.name, "Kisan Mart");
  assert.equal(pub.data.theme.colors.light.primary, "#1e40af");
  assert.equal(pub.data.theme.typography.body, "mukta");
  assert.equal(pub.data.theme.layout.sidebar, "light");
  assert.equal(pub.data.theme.defaultMode, "dark");

  // DB mein bhi (persistence)
  const row = await AppSetting.findByPk("theme.platform");
  assert.equal(row.value.radius.card, 20);
});

test("shop theme: shop admin apni shop; platform ke upar lagti hai; naam shop ka; band shop par nahi", async () => {
  const a = as(adminCookie);
  let res = await a.put(`/theme/shops/${shopA.id}`, {
    brand: { name: "Hack Name", tagline: "Shop A ki tagline" },
    colors: { light: { primary: "#B91C1C" } },
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.theme.brand.name, undefined, "shop theme mein naam nahi (shop module se)");

  res = await api(`/theme?shopId=${shopA.id}`);
  assert.equal(res.data.shop.id, shopA.id);
  assert.equal(res.data.theme.brand.name, "Test Shop Theme A");
  assert.equal(res.data.theme.brand.tagline, "Shop A ki tagline");
  assert.equal(res.data.theme.colors.light.primary, "#b91c1c", "shop ka rang");
  assert.equal(res.data.theme.colors.light.accent, "#f59e0b", "baaki platform se");
  assert.equal(res.data.theme.typography.heading, "poppins");

  // Header (x-shop-id) se bhi
  res = await api("/theme", { headers: { "x-shop-id": String(shopA.id) } });
  assert.equal(res.data.theme.colors.light.primary, "#b91c1c");

  // SUPER_ADMIN bhi kisi shop ki theme badal sakta hai
  res = await as(superCookie).put(`/theme/shops/${shopB.id}`, { radius: { base: 0 } });
  assert.equal(res.status, 200);

  await shopA.update({ status: "inactive" });
  res = await api(`/theme?shopId=${shopA.id}`);
  assert.equal(res.data.shop, null);
  assert.equal(res.data.theme.colors.light.primary, "#1e40af", "band shop -> platform theme");
  await shopA.update({ status: "active" });
});

test("logo, favicon, banners: upload, badalna, text, hatana, seema", async () => {
  const s = as(superCookie);

  let res = await upload(superCookie, "/theme/platform/assets/logo");
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const firstLogo = res.data.theme.brand.logoUrl;
  assert.ok(firstLogo);
  assert.equal(res.data.theme.brand.logoKey, undefined, "storage key bahar nahi");
  res = await upload(superCookie, "/theme/platform/assets/logo");
  assert.equal((await fetch(firstLogo)).status, 404, "purana logo hata");

  res = await upload(superCookie, "/theme/platform/assets/favicon");
  assert.ok(res.data.theme.brand.faviconUrl);

  res = await upload(superCookie, "/theme/platform/assets/pink");
  assert.equal(res.data.code, "ASSET_KIND_INVALID");
  res = await upload(adminCookie, `/theme/shops/${shopA.id}/assets/logo`);
  assert.equal(res.data.code, "ASSET_KIND_INVALID", "shop logo shops module se");
  res = await upload(superCookie, "/theme/platform/assets/banner", Buffer.from("nahi image"));
  assert.equal(res.data.code, "FILE_TYPE_INVALID");

  // 2 banners
  await upload(superCookie, "/theme/platform/assets/banner");
  res = await upload(superCookie, "/theme/platform/assets/banner");
  const [b1, b2] = res.data.theme.banners;
  assert.ok(b1.imageUrl && b2.imageUrl);

  // Text, link, kram, band; galat link reject
  res = await s.put("/theme/platform", {
    banners: [{ id: b2.id, title: "Kharif offer", linkUrl: "javascript:alert(1)" }],
  });
  assert.equal(res.data.errors["banners.0.linkUrl"], "LINK_INVALID");
  res = await s.put("/theme/platform", { banners: [{ id: "nahi-hai" }] });
  assert.equal(res.data.code, "BANNER_NOT_FOUND");

  res = await s.put("/theme/platform", {
    brand: { name: "Kisan Mart" },
    banners: [
      { id: b2.id, title: "Kharif offer", subtitle: "Beej par 10% chhoot", linkUrl: "/products", active: true },
      { id: b1.id, title: "Purana", active: false },
    ],
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.deepEqual(res.data.theme.banners.map((b) => b.id), [b2.id, b1.id], "kram badla");
  assert.ok(res.data.theme.brand.logoUrl, "save par logo bacha rahe");

  const pub = await api("/theme?shopId=none");
  assert.equal(pub.data.theme.banners.length, 1, "band banner sabko nahi dikhta");
  assert.equal(pub.data.theme.banners[0].title, "Kharif offer");

  // Banner list se hataya -> image bhi hati
  res = await s.put("/theme/platform", { banners: [{ id: b2.id, title: "Kharif offer" }] });
  assert.equal(res.data.theme.banners.length, 1);
  assert.equal((await fetch(b1.imageUrl)).status, 404);

  // Seema 5
  for (let i = 0; i < 4; i++) await upload(superCookie, "/theme/platform/assets/banner");
  res = await upload(superCookie, "/theme/platform/assets/banner");
  assert.equal(res.data.code, "BANNER_LIMIT");
  assert.equal(res.data.params.max, 5);

  // Favicon hatao
  res = await s.del("/theme/platform/assets/favicon");
  assert.equal(res.data.theme.brand.faviconUrl, undefined);
});

test("reset: sab default par, uploads bhi hatte", async () => {
  const s = as(superCookie);
  const before = (await s.get("/theme/platform")).data.theme;
  assert.ok(before.brand.logoUrl);
  const res = await s.del("/theme/platform");
  assert.deepEqual(res.data.theme, { brand: {}, banners: [] });
  assert.equal((await fetch(before.brand.logoUrl)).status, 404);
  assert.equal((await fetch(before.banners[0].imageUrl)).status, 404);
});
