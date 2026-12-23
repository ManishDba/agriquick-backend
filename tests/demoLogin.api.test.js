// Razorpay verification demo customer: tay email + tay OTP (DEMO_LOGIN_ENABLED), sirf CUSTOMER.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { DOMAIN, cleanup, startServer, sequelize, OtpCode, createUserWithRole } from "./helpers.js";

const DEMO = `razorpay-demo${DOMAIN}`;
const ADMIN_DEMO = `razorpay-admin${DOMAIN}`;
const OTP = "246810";
const demoEnv = (extra = {}) => ({ DEMO_LOGIN_ENABLED: "true", DEMO_USER_EMAIL: DEMO, DEMO_USER_OTP: OTP, ...extra });

before(async () => {
  await cleanup();
  await createUserWithRole(DEMO, "CUSTOMER", null, { name: "Demo" });
  await createUserWithRole(ADMIN_DEMO, "SUPER_ADMIN");
});

after(async () => {
  await cleanup();
  await sequelize.close();
});

test("chalu: OTP request kuch nahi bhejta, response mein OTP nahi; tay OTP se CUSTOMER login; galat OTP nahi", async () => {
  const srv = await startServer(5040, demoEnv());
  try {
    const req = await srv.api("/auth/otp/request", { method: "POST", body: { identifier: ` ${DEMO.toUpperCase()} ` } });
    assert.equal(req.status, 200, JSON.stringify(req.data));
    assert.ok(!JSON.stringify(req.data).includes(OTP));
    assert.equal(req.data.deliveredVia, "email");
    assert.equal(await OtpCode.count({ where: { identifier: DEMO } }), 0); // koi OTP bana / bheja hi nahi

    const wrong = await srv.api("/auth/otp/verify", { method: "POST", body: { identifier: DEMO, code: "111111" } });
    assert.equal(wrong.status, 400);
    assert.equal(wrong.data.code, "OTP_INVALID");

    const ok = await srv.api("/auth/otp/verify", { method: "POST", body: { identifier: DEMO, code: OTP } });
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    assert.equal(ok.data.user.role.key, "CUSTOMER");
    assert.ok(!JSON.stringify(ok.data).includes(OTP));
    const me = await srv.api("/auth/me", { cookie: ok.setCookie.split(";")[0] });
    assert.equal(me.data.user.email, DEMO);

    // Baaki users: tay OTP kaam nahi karta, asli OTP flow wahi
    const other = await srv.api("/auth/otp/verify", { method: "POST", body: { identifier: `normal${DOMAIN}`, code: OTP } });
    assert.equal(other.status, 400);
    await createUserWithRole(`normal${DOMAIN}`, "CUSTOMER");
    const normal = await srv.login(`normal${DOMAIN}`);
    assert.equal(normal.user.email, `normal${DOMAIN}`);
  } finally {
    srv.stop();
  }
});

test("demo email admin / super admin ka ho to tay OTP se login nahi", async () => {
  const srv = await startServer(5041, demoEnv({ DEMO_USER_EMAIL: ADMIN_DEMO }));
  try {
    const res = await srv.api("/auth/otp/verify", { method: "POST", body: { identifier: ADMIN_DEMO, code: OTP } });
    assert.equal(res.status, 400);
    assert.equal(res.data.user, undefined);
  } finally {
    srv.stop();
  }
});

test("band (DEMO_LOGIN_ENABLED=false) ya galat config: tay OTP kaam nahi karta", async () => {
  for (const [port, env] of [[5042, demoEnv({ DEMO_LOGIN_ENABLED: "false" })], [5043, demoEnv({ DEMO_USER_OTP: "12ab" })]]) {
    const srv = await startServer(port, env);
    try {
      const code = env.DEMO_USER_OTP === OTP ? OTP : "123456";
      const res = await srv.api("/auth/otp/verify", { method: "POST", body: { identifier: DEMO, code } });
      assert.equal(res.status, 400, JSON.stringify(res.data));
      assert.equal(res.data.user, undefined);
    } finally {
      srv.stop();
    }
  }
});
