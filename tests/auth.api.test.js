// Authentication API ka poora flow, asli server + asli database ke saath.
// OTP asli createOtp() se banta hai (email bheje bina) aur asli /otp/verify API
// se verify hota hai. Users/roles admin tests: access.api.test.js
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { DOMAIN, cleanup, startServer, sequelize, Shop, createOtp } from "./helpers.js";

let srv;
let api;
let login;

before(async () => {
  await cleanup();
  srv = await startServer(5099);
  ({ api, login } = srv);
});

after(async () => {
  srv?.stop();
  await cleanup();
  await sequelize.close();
});

test("options: email channel chalu hai", async () => {
  const res = await api("/auth/options");
  assert.deepEqual(res.data.channels, ["email"]);
});

test("validation: galat email aur galat OTP format", async () => {
  let res = await api("/auth/otp/request", { method: "POST", body: { identifier: "galat-email" } });
  assert.equal(res.status, 400);

  res = await api("/auth/otp/verify", { method: "POST", body: { identifier: `a${DOMAIN}`, code: "12" } });
  assert.equal(res.status, 400);
  assert.equal(res.data.code, "OTP_FORMAT");
  assert.equal(res.data.errors.code, "OTP_FORMAT");
});

test("error codes: galat OTP par OTP_WRONG + attemptsLeft (frontend Hindi/English ke liye)", async () => {
  const email = `codes${DOMAIN}`;
  const { code } = await createOtp({ identifier: email, channel: "email" });
  const wrong = code === "000000" ? "111111" : "000000";
  const res = await api("/auth/otp/verify", { method: "POST", body: { identifier: email, code: wrong } });
  assert.equal(res.status, 400);
  assert.equal(res.data.code, "OTP_WRONG");
  assert.equal(res.data.params.attemptsLeft, 4);
});

test("language: naya user jis bhasha mein login kare wahi save; preference badal sakte", async () => {
  const email = `hindi${DOMAIN}`;
  const { code } = await createOtp({ identifier: email, channel: "email" });
  const res = await api("/auth/otp/verify", { method: "POST", body: { identifier: email, code, language: "hi" } });
  assert.equal(res.data.user.language, "hi");
  const cookie = res.setCookie.split(";")[0];

  const upd = await api("/auth/me/preferences", { method: "PATCH", cookie, body: { language: "en" } });
  assert.equal(upd.data.user.language, "en");

  const bad = await api("/auth/me/preferences", { method: "PATCH", cookie, body: { language: "fr" } });
  assert.equal(bad.status, 400);
  assert.equal(bad.data.code, "LANGUAGE_INVALID");
});

test("OTP request ka response kabhi OTP nahi dikhata", async () => {
  const res = await api("/auth/otp/request", { method: "POST", body: { identifier: `req${DOMAIN}` } });
  // 200 (email gaya / dev fallback) ya 502 (SMTP fail) - dono mein OTP nahi hona chahiye
  assert.ok([200, 502].includes(res.status), `status ${res.status}`);
  const text = JSON.stringify(res.data);
  assert.ok(!/\b\d{6}\b/.test(text), text);
  assert.ok(!res.data.code || /^[A-Z_]+$/.test(res.data.code), text);
});

test("naya email: galat OTP fail, sahi OTP se CUSTOMER account + httpOnly cookie", async () => {
  const email = `newcustomer${DOMAIN}`;
  const { code } = await createOtp({ identifier: email, channel: "email" });
  const wrong = code === "000000" ? "111111" : "000000";

  let res = await api("/auth/otp/verify", { method: "POST", body: { identifier: email, code: wrong } });
  assert.equal(res.status, 400);

  res = await api("/auth/otp/verify", { method: "POST", body: { identifier: email, code } });
  assert.equal(res.status, 200);
  assert.equal(res.data.user.role.key, "CUSTOMER");
  assert.deepEqual(res.data.user.permissions, ["cart.manage", "complaint.create", "invoice.view", "khata.view", "order.create", "order.view", "payment.view", "review.create"]);
  assert.equal(res.data.token, undefined, "browser ko token body mein nahi milna chahiye");
  assert.equal(res.data.user.tokenVersion, undefined);
  assert.match(res.setCookie, /aq_token=/);
  assert.match(res.setCookie, /HttpOnly/i);
  assert.match(res.setCookie, /SameSite=Lax/i);
});

test("naya customer us shop se judta hai jiske header se login kiya (galat shop -> koi nahi)", async () => {
  const shop = await Shop.create({ name: "Test Signup Shop", slug: "test-shop-signup" });
  const a = await login(`homeshop${DOMAIN}`, { headers: { "x-shop-id": String(shop.id) } });
  assert.equal(a.user.shopId, shop.id);

  const b = await login(`noshop${DOMAIN}`, { headers: { "x-shop-id": "999999" } });
  assert.equal(b.user.shopId, null);
});

test("/me: cookie ke saath user, bina cookie 401, nakli token 401", async () => {
  const { cookie } = await login(`me${DOMAIN}`);
  let res = await api("/auth/me", { cookie });
  assert.equal(res.status, 200);
  assert.equal(res.data.user.email, `me${DOMAIN}`);

  res = await api("/auth/me");
  assert.equal(res.status, 401);

  res = await api("/auth/me", { cookie: "aq_token=nakli.token.hai" });
  assert.equal(res.status, 401);
});

test("theme preference save hoti hai, galat value reject", async () => {
  const { cookie } = await login(`theme${DOMAIN}`);
  let res = await api("/auth/me/preferences", { method: "PATCH", cookie, body: { themePreference: "dark" } });
  assert.equal(res.status, 200);
  assert.equal(res.data.user.themePreference, "dark");

  res = await api("/auth/me/preferences", { method: "PATCH", cookie, body: { themePreference: "pink" } });
  assert.equal(res.status, 400);
});

test("logout cookie hatata hai; logout-all purane tokens bekaar karta hai", async () => {
  const { cookie } = await login(`logout${DOMAIN}`);
  const out = await api("/auth/logout", { method: "POST", cookie });
  assert.equal(out.status, 200);
  assert.match(out.setCookie, /aq_token=;/);

  const s1 = await login(`logoutall${DOMAIN}`);
  assert.equal((await api("/auth/logout-all", { method: "POST", cookie: s1.cookie })).status, 200);
  assert.equal((await api("/auth/me", { cookie: s1.cookie })).status, 401);
});

test("galat JSON body par 400 (500 nahi)", async () => {
  const res = await fetch(`${srv.base}/auth/otp/request`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{galat json",
  });
  assert.equal(res.status, 400);
});
