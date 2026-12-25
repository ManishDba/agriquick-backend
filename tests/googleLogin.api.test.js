// "Sign in with Google": nakli Google (apni key + local JWKS server), asli endpoint. Sirf CUSTOMER.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { generateKeyPairSync } from "node:crypto";
import jwt from "jsonwebtoken";
import { DOMAIN, cleanup, startServer, sequelize, User, createUserWithRole } from "./helpers.js";

const CLIENT = "agriquick-test.apps.googleusercontent.com";
const google = generateKeyPairSync("rsa", { modulusLength: 2048 });
const attacker = generateKeyPairSync("rsa", { modulusLength: 2048 });
let jwks, srv, off;

/** Google jaisa ID token. claims / options se bigaad sakte hain */
const token = (email, claims = {}, { key = google.privateKey, kid = "k1", ...options } = {}) =>
  jwt.sign({ email, email_verified: true, hd: "agriquick.test", name: "Ramesh", sub: "g-1", ...claims }, key, {
    algorithm: "RS256", keyid: kid, audience: CLIENT, issuer: "https://accounts.google.com", expiresIn: "1h", ...options,
  });
const login = (credential, body = {}) => srv.api("/auth/google", { method: "POST", body: { credential, ...body } });

before(async () => {
  await cleanup();
  jwks = createServer((req, res) => {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ keys: [{ ...google.publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256", use: "sig" }] }));
  });
  await new Promise((r) => jwks.listen(0, "127.0.0.1", r));
  const GOOGLE_JWKS_URL = `http://127.0.0.1:${jwks.address().port}/`;
  srv = await startServer(5042, { GOOGLE_CLIENT_ID: CLIENT, GOOGLE_JWKS_URL });
  off = await startServer(5043, { GOOGLE_CLIENT_ID: "", GOOGLE_JWKS_URL });
});

after(async () => {
  srv?.stop();
  off?.stop();
  jwks?.close();
  await cleanup();
  await sequelize.close();
});

test("naya email: CUSTOMER banta hai (naam, bhasha), session chalta hai; dobara wahi account", async () => {
  const email = `google-new${DOMAIN}`;
  const first = await login(token(email.toUpperCase()), { language: "hi" });
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.equal(first.data.user.role.key, "CUSTOMER");
  assert.equal(first.data.user.name, "Ramesh");
  assert.equal(first.data.user.language, "hi");
  assert.equal(first.data.token, undefined); // browser ko sirf httpOnly cookie
  assert.match(first.setCookie, /HttpOnly/i);
  const me = await srv.api("/auth/me", { cookie: first.setCookie.split(";")[0] });
  assert.equal(me.data.user.email, email);

  const again = await login(token(email));
  assert.equal(again.data.user.id, first.data.user.id);
  assert.equal(await User.count({ where: { email } }), 1);
});

test("OTP wala purana customer: wahi account, uska naam nahi badalta", async () => {
  const user = await createUserWithRole(`google-old${DOMAIN}`, "CUSTOMER", null, { name: "Purana Naam" });
  const res = await login(token(user.email));
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.user.id, user.id);
  assert.equal(res.data.user.name, "Purana Naam");
});

test("ek saath do tap: ek hi account, dono login", async () => {
  const email = `google-twice${DOMAIN}`;
  const all = await Promise.all([login(token(email)), login(token(email)), login(token(email))]);
  assert.deepEqual(all.map((r) => r.status), [200, 200, 200]);
  assert.equal(await User.count({ where: { email } }), 1);
});

test("admin / staff Google se nahi, cookie nahi milti; band account nahi", async () => {
  for (const role of ["SUPER_ADMIN", "SHOP_ADMIN"]) {
    const user = await createUserWithRole(`google-${role.toLowerCase()}${DOMAIN}`, role);
    const res = await login(token(user.email));
    assert.equal(res.status, 403);
    assert.equal(res.data.code, "GOOGLE_CUSTOMER_ONLY");
    assert.equal(res.setCookie, null);
  }
  const blocked = await createUserWithRole(`google-blocked${DOMAIN}`, "CUSTOMER", null, { status: "blocked" });
  const res = await login(token(blocked.email));
  assert.equal(res.status, 403);
  assert.equal(res.data.code, "ACCOUNT_INACTIVE");
  assert.equal(res.setCookie, null);
});

test("nakli / purana / kisi aur app ka token: login nahi, account nahi banta", async () => {
  const email = `google-bad${DOMAIN}`;
  const hs = jwt.sign({ email, email_verified: true, hd: "x" }, "secret", { algorithm: "HS256", keyid: "k1", audience: CLIENT, issuer: "https://accounts.google.com" });
  const bad = {
    "doosre ki key": token(email, {}, { key: attacker.privateKey }),
    "anjaan kid": token(email, {}, { kid: "k2" }),
    "doosri app": token(email, {}, { audience: "other.apps.googleusercontent.com" }),
    "galat issuer": token(email, {}, { issuer: "https://evil.example" }),
    "expire": token(email, {}, { expiresIn: "-5m" }),
    "email verified nahi": token(email, { email_verified: false }),
    "HS256": hs,
    "kachra": "abc.def.ghi",
  };
  for (const [name, credential] of Object.entries(bad)) {
    const res = await login(credential);
    assert.equal(res.status, 401, `${name}: ${JSON.stringify(res.data)}`);
    assert.equal(res.data.code, "GOOGLE_TOKEN_INVALID", name);
    assert.equal(res.setCookie, null, name);
  }
  assert.equal(await User.count({ where: { email } }), 0);
});

test("Gmail / Workspace ke bahar ka email: OTP", async () => {
  const email = `google-other${DOMAIN}`;
  const res = await login(token(email, { hd: undefined }));
  assert.equal(res.status, 403);
  assert.equal(res.data.code, "GOOGLE_USE_OTP");
  assert.equal(await User.count({ where: { email } }), 0);
});

test("options: client ID sirf chalu hone par; band ho to endpoint login nahi karta", async () => {
  assert.equal((await srv.api("/auth/options")).data.googleClientId, CLIENT);
  assert.equal((await off.api("/auth/options")).data.googleClientId, undefined);
  const res = await off.api("/auth/google", { method: "POST", body: { credential: token(`google-off${DOMAIN}`) } });
  assert.equal(res.status, 400);
  assert.equal(res.data.code, "CHANNEL_UNAVAILABLE");
});
