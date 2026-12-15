// Super Admin: shop banao -> email ko us shop ka Shop Admin banao -> wo email login kare to Shop Admin (wahi shop).
// Pehle se bana account (jaise customer bankar login kiya) bhi Shop Admin banaya ja sakta hai. Asli server + DB.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { DOMAIN, cleanup, startServer, sequelize, Shop, createUserWithRole } from "./helpers.js";

let srv;
let api;
let login;
let s;
const ids = {};
const as = (cookie) => ({
  cookie,
  get: (p) => api(p, { cookie }),
  post: (p, body) => api(p, { method: "POST", cookie, body }),
  patch: (p, body) => api(p, { method: "PATCH", cookie, body }),
});

before(async () => {
  await cleanup();
  srv = await startServer(5058);
  ({ api, login } = srv);
  await createUserWithRole(`assignsuper${DOMAIN}`, "SUPER_ADMIN");
  s = as((await login(`assignsuper${DOMAIN}`)).cookie);
});

after(async () => {
  srv?.stop();
  await cleanup();
  await sequelize.close();
});

test("super admin shop banata hai, naye email ko Shop Admin banata hai -> wo login par Shop Admin (wahi shop)", async () => {
  let res = await s.post("/shops", { name: "Test Shop Assign A", phone: "9822011700", ownerName: "Ganesh Owner", address: "Plot 4, Market Yard", city: "Pune", state: "Maharashtra", pincode: "411037" });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  ids.shopA = res.data.shop.id;
  const resB = await s.post("/shops", { name: "Test Shop Assign B", phone: "9822011701", ownerName: "Ganesh Owner", address: "Plot 4, Market Yard", city: "Pune", state: "Maharashtra", pincode: "411037" });
  assert.equal(resB.status, 201, JSON.stringify(resB.data));
  ids.shopB = resB.data.shop.id;

  res = await s.post("/access/users", { name: "Ganesh Owner", email: `assignadmin${DOMAIN}`, roleKey: "SHOP_ADMIN", shopId: ids.shopA });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  assert.equal((await s.get(`/shops/${ids.shopA}`)).data.shop.adminCount, 1);

  const { cookie, user } = await login(`assignadmin${DOMAIN}`);
  assert.deepEqual([user.role.key, user.shop?.id], ["SHOP_ADMIN", ids.shopA]);
  const a = as(cookie);
  ids.adminA = a;
  assert.equal((await a.get("/auth/me")).status, 200);
  assert.equal((await a.get("/orders")).status, 200); // shop admin ka kaam chalta hai
  assert.equal((await a.get(`/shops/${ids.shopB}`)).status, 404); // doosri shop nahi
});

test("pehle se customer bana email (EMAIL_TAKEN) -> wahi account Shop Admin banao -> agli login par Shop Admin", async () => {
  await createUserWithRole(`assigncust${DOMAIN}`, "CUSTOMER", null, { name: "Typo Customer" });
  let res = await s.post("/access/users", { name: "Shop Owner", email: `assigncust${DOMAIN}`, roleKey: "SHOP_ADMIN", shopId: ids.shopB });
  assert.deepEqual([res.status, res.data.code], [409, "EMAIL_TAKEN"]);

  // Screen yahi karti hai: email se dhoondo, phir role + shop badlo
  const found = (await s.get(`/access/users?search=${encodeURIComponent(`assigncust${DOMAIN}`)}`)).data.users.find((u) => u.email === `assigncust${DOMAIN}`);
  assert.equal(found.role.key, "CUSTOMER");
  res = await s.patch(`/access/users/${found.id}`, { roleKey: "SHOP_ADMIN", shopId: ids.shopB });
  assert.equal(res.status, 200, JSON.stringify(res.data));

  const { user } = await login(`assigncust${DOMAIN}`);
  assert.deepEqual([user.role.key, user.shop?.id], ["SHOP_ADMIN", ids.shopB]);
  assert.equal((await s.get(`/shops/${ids.shopB}`)).data.shop.adminCount, 1);
});

test("shop admin doosri shop ke liye admin nahi bana sakta; shop ke bina Shop Admin nahi", async () => {
  assert.equal((await s.post("/access/users", { name: "No Shop", email: `assignnoshop${DOMAIN}`, roleKey: "SHOP_ADMIN" })).data.code, "SHOP_REQUIRED");
  // Shop A ka admin: naya staff hamesha apni hi shop mein (shopB maange to bhi)
  const res = await ids.adminA.post("/access/users", { name: "Helper", email: `assignhelper${DOMAIN}`, roleKey: "SHOP_ADMIN", shopId: ids.shopB });
  if (res.status === 201) assert.equal(res.data.user.shop?.id ?? res.data.user.shopId, ids.shopA);
  else assert.ok([403, 400].includes(res.status), JSON.stringify(res.data));
  assert.equal((await s.get(`/shops/${ids.shopB}`)).data.shop.adminCount, 1);
});
