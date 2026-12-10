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

test("production mein DEV_LOGIN=true ho tab bhi band", async () => {
  const srv = await startServer(5094, { DEV_LOGIN: "true", NODE_ENV: "production" });
  try {
    const res = await srv.api("/auth/dev/login", { method: "POST", body: { email: DEMO } });
    assert.equal(res.status, 404);
    assert.equal(res.setCookie, null);
  } finally {
    srv.stop();
  }
});

test("development: demo account khulta hai; asli account, anjaan ya blocked nahi", async () => {
  const srv = await startServer(5093, { DEV_LOGIN: "true", NODE_ENV: "development" });
  try {
    const opts = await srv.api("/auth/options");
    assert.equal(opts.data.devLogin, true);

    const list = await srv.api("/auth/dev/accounts");
    assert.equal(list.status, 200);
    assert.ok(list.data.accounts.some((a) => a.email === DEMO && a.role.key === "SUPER_ADMIN"));
    assert.ok(list.data.accounts.every((a) => a.email.endsWith("@agriquick.local")));

    const res = await srv.api("/auth/dev/login", { method: "POST", body: { email: " TestDemo@agriquick.local " } });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.equal(res.data.user.role.key, "SUPER_ADMIN");
    assert.equal(res.data.token, undefined);
    assert.match(res.setCookie, /HttpOnly/i);
    const me = await srv.api("/auth/me", { cookie: res.setCookie.split(";")[0] });
    assert.equal(me.data.user.email, DEMO);

    // Asli (doosre domain ka) account is raaste se kabhi nahi
    const real = await srv.api("/auth/dev/login", { method: "POST", body: { email: `real${DOMAIN}` } });
    assert.equal(real.status, 404);
    assert.equal(real.setCookie, null);

    assert.equal((await srv.api("/auth/dev/login", { method: "POST", body: { email: "nahi-hai@agriquick.local" } })).status, 404);
    assert.equal((await srv.api("/auth/dev/login", { method: "POST", body: {} })).status, 404);

    const blocked = await srv.api("/auth/dev/login", { method: "POST", body: { email: BLOCKED } });
    assert.equal(blocked.status, 403);
    assert.equal(blocked.data.code, "ACCOUNT_INACTIVE");
  } finally {
    srv.stop();
  }
});
