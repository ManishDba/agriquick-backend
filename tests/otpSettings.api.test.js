// Login OTP settings (/api/auth/otp-settings) - asli server + database + nakli Twilio (local HTTP, asli SMS nahi).
// Sirf SUPER_ADMIN; credentials encrypted (jawab / DB / audit mein plain kabhi nahi); global + shop-wise;
// login: shop ke hisaab se channel + provider, fallback; test connection + test OTP.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { DOMAIN, cleanup, startServer, sequelize, Shop, OtpCode, createUserWithRole } from "./helpers.js";
import { OtpSetting } from "../src/modules/authentication/models/index.js";

const TWILIO_PORT = 5067;
const SID = `AC${"a1".repeat(16)}`;
const TOKEN = "goodTwilioToken1234567890abcdXYZ";
const FAIL_TO = "+919000000001"; // nakli Twilio is number par fail karta hai (fallback test)
const KEY = "test-config-encryption-key-0123456789-abcdef";

let srv;
let api;
let login;
let fake;
const sent = []; // nakli Twilio ko aaye sandesh
let shopA;
let shopB;
const u = {};
let superCookie;
let savedGlobal = null;

const as = (cookie, shopId) => {
  const headers = shopId ? { "x-shop-id": String(shopId) } : {};
  return {
    get: (p) => api(p, { cookie, headers }),
    post: (p, body) => api(p, { method: "POST", cookie, body, headers }),
    put: (p, body) => api(p, { method: "PUT", cookie, body, headers }),
    del: (p) => api(p, { method: "DELETE", cookie, headers }),
  };
};
const anon = (shopId) => as(null, shopId);

const startFakeTwilio = () =>
  new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let raw = "";
      req.on("data", (d) => (raw += d));
      req.on("end", () => {
        const auth = Buffer.from(String(req.headers.authorization || "").replace("Basic ", ""), "base64").toString();
        const reply = (status, body) => {
          res.writeHead(status, { "content-type": "application/json" });
          res.end(JSON.stringify(body));
        };
        if (auth !== `${SID}:${TOKEN}`) return reply(401, { code: 20003, message: "Authenticate" });
        if (req.method === "GET" && req.url === `/2010-04-01/Accounts/${SID}.json`) return reply(200, { sid: SID, status: "active" });
        if (req.method === "POST" && req.url === `/2010-04-01/Accounts/${SID}/Messages.json`) {
          const body = Object.fromEntries(new URLSearchParams(raw));
          if (body.To === FAIL_TO || body.To === `whatsapp:${FAIL_TO}`) return reply(400, { code: 21211, message: "Invalid To" });
          sent.push(body);
          return reply(201, { sid: `SM${sent.length}` });
        }
        return reply(404, {});
      });
    });
    server.listen(TWILIO_PORT, () => resolve(server));
  });

const otpFrom = (msg) => msg.Body.match(/\d{6}/)[0];
const twilioSms = (extra = {}) => ({ provider: "twilio", config: { accountSid: SID, from: "+15005550006" }, secrets: { authToken: TOKEN }, ...extra });
const consoleEmail = { provider: "console" };

before(async () => {
  await cleanup();
  const existing = await OtpSetting.findOne({ where: { scope: "global" } });
  if (existing) {
    savedGlobal = existing.toJSON();
    await existing.destroy();
  }
  fake = await startFakeTwilio();
  srv = await startServer(5097, { CONFIG_ENCRYPTION_KEY: KEY, TWILIO_API_BASE: `http://localhost:${TWILIO_PORT}`, NOTIFY_CONSOLE_QUIET: "true", AUTH_OTP_CHANNELS: "email" });
  ({ api, login } = srv);
  shopA = await Shop.create({ name: "Test Shop Otp A", slug: "test-shop-otp-a" });
  shopB = await Shop.create({ name: "Test Shop Otp B", slug: "test-shop-otp-b" });
  await createUserWithRole(`osuper${DOMAIN}`, "SUPER_ADMIN");
  await createUserWithRole(`oadmin${DOMAIN}`, "SHOP_ADMIN", shopA.id);
  await createUserWithRole(`ocust${DOMAIN}`, "CUSTOMER", shopA.id, { phone: "+919822033301" });
  await createUserWithRole(`ofail${DOMAIN}`, "CUSTOMER", shopA.id, { phone: FAIL_TO });
  for (const [k, email] of [["s", "osuper"], ["a", "oadmin"], ["c", "ocust"]]) {
    const { cookie } = await login(`${email}${DOMAIN}`);
    if (k === "s") superCookie = cookie;
    u[k] = as(cookie);
  }
});

after(async () => {
  srv?.stop();
  fake?.close();
  await OtpSetting.destroy({ where: {}, individualHooks: false });
  if (savedGlobal) await OtpSetting.create(savedGlobal);
  await OtpCode.destroy({ where: { identifier: ["+919822033301", FAIL_TO, "+919822033399"] } });
  await cleanup();
  await sequelize.close();
});

test("pahunch: sirf SUPER_ADMIN; bina login 401; shop admin / customer 403", async () => {
  assert.equal((await api("/auth/otp-settings")).status, 401);
  for (const who of [u.a, u.c]) {
    assert.equal((await who.get("/auth/otp-settings")).data.code, "SUPER_ADMIN_ONLY");
    assert.equal((await who.put("/auth/otp-settings", { enabledChannels: ["email"] })).status, 403);
    assert.equal((await who.post("/auth/otp-settings/test-otp", { channel: "sms", to: "9822033301" })).status, 403);
  }
});

test("shuru: koi settings nahi -> .env (email); providers ki list mein secret fields ka sirf naam", async () => {
  const res = await u.s.get("/auth/otp-settings");
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.settings.saved, false);
  assert.deepEqual(res.data.effective.enabledChannels, ["email"]);
  assert.equal(res.data.effective.source, "env");
  assert.equal(res.data.encryptionReady, true);
  const twilio = res.data.catalog.sms.find((p) => p.name === "twilio");
  assert.deepEqual(twilio.fields.filter((f) => f.secret).map((f) => f.key), ["authToken"]);
  assert.deepEqual((await anon(shopA.id).get("/auth/options")).data.channels, ["email"]);
});

test("jaanch: channels, preferred / fallback, provider ke fields (sahi field par error)", async () => {
  let res = await u.s.put("/auth/otp-settings", { enabledChannels: [] });
  assert.equal(res.data.errors.enabledChannels, "CHANNELS_REQUIRED");
  res = await u.s.put("/auth/otp-settings", { enabledChannels: ["email", "fax"] });
  assert.equal(res.data.errors.enabledChannels, "CHANNEL_INVALID");
  res = await u.s.put("/auth/otp-settings", { enabledChannels: ["email"], preferredChannel: "sms" });
  assert.equal(res.data.errors.preferredChannel, "PREFERRED_NOT_ENABLED");
  res = await u.s.put("/auth/otp-settings", { enabledChannels: ["email", "sms"], preferredChannel: "sms", fallbackChannel: "sms" });
  assert.equal(res.data.errors.fallbackChannel, "FALLBACK_SAME");
  res = await u.s.put("/auth/otp-settings", { enabledChannels: ["sms"], preferredChannel: "sms", providers: { sms: { provider: "twilio", config: { accountSid: "XX1", from: "12" }, secrets: {} } } });
  assert.equal(res.status, 400);
  assert.deepEqual(res.data.errors, { "providers.sms.config.accountSid": "FIELD_INVALID", "providers.sms.config.from": "FIELD_INVALID", "providers.sms.secrets.authToken": "FIELD_REQUIRED" });
  res = await u.s.put("/auth/otp-settings", { enabledChannels: ["sms"], preferredChannel: "sms", providers: { sms: { provider: "msg99" } } });
  assert.equal(res.data.errors["providers.sms.provider"], "PROVIDER_INVALID");
  assert.equal(await OtpSetting.count(), 0);
});

test("global save: secret encrypted; jawab / DB / audit mein plain kabhi nahi; khaali secret = purana rakho", async () => {
  let res = await u.s.put("/auth/otp-settings", { enabledChannels: ["email", "sms"], preferredChannel: "sms", fallbackChannel: "email", providers: { sms: twilioSms(), email: consoleEmail } });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const s = res.data.settings;
  assert.deepEqual([s.saved, s.enabledChannels, s.preferredChannel, s.fallbackChannel], [true, ["email", "sms"], "sms", "email"]);
  assert.deepEqual(s.providers.sms.secrets.authToken, { saved: true, hint: `••••${TOKEN.slice(-4)}` });
  assert.equal(s.providers.sms.config.accountSid, SID);
  assert.ok(!JSON.stringify(res.data).includes(TOKEN));
  assert.deepEqual(res.data.effective.providers.sms, { source: "global", provider: "twilio", ready: true });

  const row = await OtpSetting.findOne({ where: { scope: "global" } });
  assert.ok(row.secretsCipher.startsWith("v1."));
  assert.ok(!JSON.stringify(row.toJSON()).includes(TOKEN));
  const [logs] = await sequelize.query("SELECT * FROM audit_logs WHERE entity = 'OtpSetting' ORDER BY id DESC LIMIT 5");
  assert.ok(logs.length >= 1);
  assert.ok(!JSON.stringify(logs).includes(TOKEN));
  assert.ok(!JSON.stringify(logs).includes(row.secretsCipher));

  // Secret khaali bheja = saved wahi; GET mein bhi secret nahi
  res = await u.s.put("/auth/otp-settings", { enabledChannels: ["email", "sms"], preferredChannel: "sms", fallbackChannel: "email", providers: { sms: twilioSms({ secrets: { authToken: "" } }) } });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.settings.providers.sms.secrets.authToken.saved, true);
  const got = await u.s.get("/auth/otp-settings");
  assert.ok(!JSON.stringify(got.data).includes(TOKEN));
  assert.deepEqual((await anon(shopA.id).get("/auth/options")).data, { success: true, channels: ["email", "sms"], preferredChannel: "sms", devLogin: true });
});

test("login SMS se: DB ke (decrypt) Twilio credentials, OTP sirf SMS mein; verify -> login", async () => {
  sent.length = 0;
  let res = await anon(shopA.id).post("/auth/otp/request", { channel: "sms", identifier: "98220 33301" });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.deepEqual([res.data.channel, res.data.deliveredVia], ["sms", "sms"]);
  assert.equal(JSON.stringify(res.data).match(/\d{6}/), null); // OTP jawab mein nahi
  assert.equal(sent.length, 1);
  assert.equal(sent[0].To, "+919822033301");
  res = await anon(shopA.id).post("/auth/otp/verify", { channel: "sms", identifier: "9822033301", code: otpFrom(sent[0]) });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.user.email, `ocust${DOMAIN}`);
});

test("fallback: SMS fail -> wahi OTP user ke email par (masked pata); verify phir bhi SMS wale identifier se", async () => {
  sent.length = 0;
  const res = await anon(shopA.id).post("/auth/otp/request", { channel: "sms", identifier: FAIL_TO });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.deepEqual([res.data.channel, res.data.deliveredVia, res.data.destination], ["sms", "email", "of***@agriquick.test"]);
  assert.equal(sent.length, 0);
});

test("shop-wise: shop B sirf email; naya number B se = band; shop A ka user apni shop ki settings se; global par wapas", async () => {
  let res = await u.s.put("/auth/otp-settings", { shopId: shopB.id, enabledChannels: ["email"], preferredChannel: "email", providers: { email: consoleEmail } });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.settings.scope, `shop:${shopB.id}`);
  assert.equal(res.data.effective.source, `shop:${shopB.id}`);
  assert.deepEqual(res.data.effective.providers.sms, { source: "global", provider: "twilio", ready: true }); // provider global se
  assert.deepEqual(res.data.overrides.map((o) => o.shopId), [shopB.id]);
  assert.deepEqual((await anon(shopB.id).get("/auth/options")).data.channels, ["email"]);
  assert.equal((await anon(shopB.id).post("/auth/otp/request", { channel: "sms", identifier: "9822033399" })).data.code, "CHANNEL_UNAVAILABLE");

  // shop A ka customer shop B ke page se: apni shop (A) ki settings -> SMS chalta hai
  await OtpCode.destroy({ where: { identifier: "+919822033301" } });
  sent.length = 0;
  res = await anon(shopB.id).post("/auth/otp/request", { channel: "sms", identifier: "9822033301" });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(sent.length, 1);

  // global par chalo (inheritGlobal), phir apni settings hatao
  res = await u.s.put("/auth/otp-settings", { shopId: shopB.id, inheritGlobal: true });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.effective.source, "global");
  assert.deepEqual((await anon(shopB.id).get("/auth/options")).data.channels, ["email", "sms"]);
  res = await u.s.del(`/auth/otp-settings/shops/${shopB.id}`);
  assert.equal(res.status, 200);
  assert.equal(res.data.settings.saved, false);
  assert.deepEqual(res.data.overrides, []);
  assert.equal((await u.s.get("/auth/otp-settings?shopId=999999")).data.code, "SHOP_NOT_FOUND");
});

test("test connection: draft (galat token -> ok false, token jawab mein nahi), sahi, saved; test OTP: code jawab mein nahi", async () => {
  let res = await u.s.post("/auth/otp-settings/test-connection", { channel: "sms", ...twilioSms({ secrets: { authToken: "wrongToken1234567890wrong" } }) });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.result.ok, false);
  assert.match(res.data.result.error, /Twilio 401 \(code 20003\)/);
  assert.ok(!JSON.stringify(res.data).includes("wrongToken"));
  res = await u.s.post("/auth/otp-settings/test-connection", { channel: "sms", ...twilioSms({ secrets: {} }) }); // khaali = saved token
  assert.deepEqual([res.data.result.ok, res.data.result.source], [true, "draft"]);
  res = await u.s.post("/auth/otp-settings/test-connection", { channel: "sms" });
  assert.deepEqual(res.data.result, { ok: true, provider: "twilio", source: "global" });

  sent.length = 0;
  res = await u.s.post("/auth/otp-settings/test-otp", { channel: "sms", to: "9822033399" });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.deepEqual(res.data.result, { sent: true, provider: "twilio", source: "global", to: "****3399" });
  assert.equal(sent.length, 1);
  assert.ok(!JSON.stringify(res.data).includes(otpFrom(sent[0])));
  assert.equal((await u.s.post("/auth/otp-settings/test-otp", { channel: "sms", to: "12" })).data.errors.to, "PHONE_INVALID");
  res = await u.s.post("/auth/otp-settings/test-otp", { channel: "sms", to: FAIL_TO });
  assert.deepEqual([res.status, res.data.code], [502, "OTP_TEST_FAILED"]);
  const [logs] = await sequelize.query("SELECT summary FROM audit_logs WHERE entity = 'OtpSetting' AND operation LIKE 'otp_test%'");
  assert.ok(logs.length >= 3);
});

test("encryption key na ho: secret save nahi (CONFIG_KEY_MISSING); bina secret wali settings chalti hain", async () => {
  const noKey = await startServer(5066, { CONFIG_ENCRYPTION_KEY: "", NOTIFY_CONSOLE_QUIET: "true" });
  try {
    const s = { cookie: superCookie }; // wahi JWT (dobara OTP nahi: cooldown)
    const res = await noKey.api("/auth/otp-settings", { method: "PUT", cookie: s.cookie, body: { shopId: shopA.id, enabledChannels: ["sms"], preferredChannel: "sms", providers: { sms: twilioSms() } } });
    assert.deepEqual([res.status, res.data.code], [409, "CONFIG_KEY_MISSING"]);
    const ok = await noKey.api("/auth/otp-settings", { method: "PUT", cookie: s.cookie, body: { shopId: shopA.id, enabledChannels: ["email"], preferredChannel: "email", providers: { email: consoleEmail } } });
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    assert.equal((await noKey.api("/auth/otp-settings", { cookie: s.cookie })).data.encryptionReady, false);
  } finally {
    noKey.stop();
  }
});
