// Dev quick login: sirf development + DEV_LOGIN=true + @agriquick.local accounts.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { DOMAIN, cleanup, startServer, sequelize, User, createUserWithRole } from "./helpers.js";

const DEMO = "testdemo@agriquick.local";
const BLOCKED = "testdemo-blocked@agriquick.local";

before(async () => {
  await cleanup();
  await User.destroy({ where: { email: [DEMO, BLOCKED] } });
  await createUserWithRole(DEMO, "SUPER_ADMIN", null, { name: "Test Demo" });
  await createUserWithRole(BLOCKED, "CUSTOMER", null, { status: "blocked" });
  await createUserWithRole(`real${DOMAIN}`, "SUPER_ADMIN");
});

after(async () => {
  await User.destroy({ where: { email: [DEMO, BLOCKED] } });
  await cleanup();
  await sequelize.close();
});

test("DEV_LOGIN band ho to route hi nahi (404) aur options mein flag nahi", async () => {
  const srv = await startServer(5095, { DEV_LOGIN: "false" });
  try {
    const res = await srv.api("/auth/dev/login", { method: "POST", body: { email: DEMO } });
    assert.equal(res.status, 404);
    assert.equal((await srv.api("/auth/dev/accounts")).status, 404);
    assert.equal((await srv.api("/auth/options")).data.devLogin, undefined);
  } finally {
    srv.stop();
  }
});

test("production mein DEV_LOGIN=true ho to server chalta hi nahi (production env jaanch)", async () => {
  await assert.rejects(startServer(5094, { DEV_LOGIN: "true", NODE_ENV: "production" }), /DEV_LOGIN must be off in production/);
});

test("development: demo account kahin se; asli account sirf localhost se (id / email); anjaan ya blocked nahi", async () => {
  const srv = await startServer(5093, { DEV_LOGIN: "true", NODE_ENV: "development", TRUST_PROXY: "1" });
  try {
    const opts = await srv.api("/auth/options");
    assert.equal(opts.data.devLogin, true);

    const list = await srv.api("/auth/dev/accounts");
    assert.equal(list.status, 200);
    assert.ok(list.data.accounts.some((a) => a.email === DEMO && a.role.key === "SUPER_ADMIN"));
    // localhost se saare users (asli bhi); bahar se (proxy ke peeche, doosra IP) sirf demo
    assert.ok(list.data.accounts.some((a) => a.email === `real${DOMAIN}`));
    const remote = { "x-forwarded-for": "203.0.113.7" };
    const remoteList = await srv.api("/auth/dev/accounts", { headers: remote });
    assert.ok(remoteList.data.accounts.length > 0 && remoteList.data.accounts.every((a) => a.email.endsWith("@agriquick.local")));

    const res = await srv.api("/auth/dev/login", { method: "POST", body: { email: " TestDemo@agriquick.local " } });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.equal(res.data.user.role.key, "SUPER_ADMIN");
    assert.equal(res.data.token, undefined);
    assert.match(res.setCookie, /HttpOnly/i);
    const me = await srv.api("/auth/me", { cookie: res.setCookie.split(";")[0] });
    assert.equal(me.data.user.email, DEMO);

    // Asli account: bahar se kabhi nahi; isi computer (localhost) se haan - id ya email se
    const realRemote = await srv.api("/auth/dev/login", { method: "POST", body: { email: `real${DOMAIN}` }, headers: remote });
    assert.equal(realRemote.status, 404);
    assert.equal(realRemote.setCookie, null);
    const realId = list.data.accounts.find((a) => a.email === `real${DOMAIN}`).id;
    const real = await srv.api("/auth/dev/login", { method: "POST", body: { userId: realId } });
    assert.equal(real.status, 200, JSON.stringify(real.data));
    assert.equal(real.data.user.email, `real${DOMAIN}`);

    assert.equal((await srv.api("/auth/dev/login", { method: "POST", body: { email: "nahi-hai@agriquick.local" } })).status, 404);
    assert.equal((await srv.api("/auth/dev/login", { method: "POST", body: {} })).status, 404);

    const blocked = await srv.api("/auth/dev/login", { method: "POST", body: { email: BLOCKED } });
    assert.equal(blocked.status, 403);
    assert.equal(blocked.data.code, "ACCOUNT_INACTIVE");
  } finally {
    srv.stop();
  }
});
