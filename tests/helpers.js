// API tests ke common helpers: asli server (alag port) + asli database.
// Saara test data "@agriquick.test" / "test-shop-" / "TEST_" / "test." se pehchana jata hai
// aur shuru + aakhir mein saaf hota hai.
import "dotenv/config";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { Op } from "sequelize";
import sequelize from "../src/config/db.js";
import { User, Role, Permission, OtpCode } from "../src/modules/authentication/models/index.js";
import { Shop } from "../src/modules/shops/index.js";
import { createOtp } from "../src/modules/authentication/services/otp.service.js";
import { removeFile } from "../src/core/storage.js";
import Category from "../src/modules/categories/models/category.model.js";

export const DOMAIN = "@agriquick.test";
export { sequelize, User, Role, Permission, OtpCode, Shop, Category, createOtp };

export const cleanup = async () => {
  await OtpCode.destroy({ where: { identifier: { [Op.like]: `%${DOMAIN}` } } });
  await User.destroy({ where: { email: { [Op.like]: `%${DOMAIN}` } } });
  const testShops = await Shop.findAll({ where: { slug: { [Op.like]: "test-shop-%" } } });
  // Test categories (naam "Test ..." ya test shop ki): pehle parent hatao (RESTRICT), phir image + row
  const testCats = {
    [Op.or]: [{ slug: { [Op.like]: "test-%" } }, { shopId: testShops.map((s) => s.id) }],
  };
  for (const c of await Category.findAll({ where: testCats })) await removeFile(c.imageKey);
  await Category.update({ parentId: null }, { where: testCats });
  await Category.destroy({ where: testCats });
  for (const shop of testShops) await removeFile(shop.logoKey); // test logo files bhi
  await Shop.destroy({ where: { slug: { [Op.like]: "test-shop-%" } } });
  const testRoles = await Role.findAll({ where: { key: { [Op.like]: "TEST_%" } } });
  for (const role of testRoles) await role.setPermissions([]);
  await Role.destroy({ where: { key: { [Op.like]: "TEST_%" } } });
  const testPerms = await Permission.findAll({ where: { key: { [Op.like]: "test.%" } } });
  for (const p of testPerms) await p.setRoles([]);
  await Permission.destroy({ where: { key: { [Op.like]: "test.%" } } });
};

/** Server chalu karo; { api, stop } lautata hai. env: .env ke upar override (jaise { DEV_LOGIN: "false" }) */
export const startServer = async (port, env = {}) => {
  const base = `http://localhost:${port}/api`;
  const server = spawn(process.execPath, ["src/server.js"], {
    env: { ...process.env, PORT: String(port), ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  server.stderr.on("data", (d) => (log += d));
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`server start nahi hua\n${log}`)), 20000);
    server.stdout.on("data", (d) => {
      if (d.toString().includes("Server running")) {
        clearTimeout(timer);
        resolve();
      }
    });
    server.on("exit", (code) => reject(new Error(`server exited ${code}\n${log}`)));
  });

  const api = async (path, { method = "GET", body, cookie, headers = {} } = {}) => {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data, setCookie: res.headers.get("set-cookie") };
  };

  // Asli OTP banao (DB mein hash), phir asli verify API se login
  const login = async (rawEmail, extra = {}) => {
    const email = rawEmail.toLowerCase(); // API bhi email chhote akshar mein karti hai
    const { code } = await createOtp({ identifier: email, channel: "email" });
    const res = await api("/auth/otp/verify", { method: "POST", body: { identifier: email, code }, ...extra });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    return { cookie: res.setCookie.split(";")[0], user: res.data.user, setCookie: res.setCookie };
  };

  return { base, api, login, stop: () => server.kill() };
};

export const createUserWithRole = async (email, roleKey, shopId = null, extra = {}) => {
  const role = await Role.findOne({ where: { key: roleKey } });
  return User.create({ email, name: extra.name || roleKey, roleId: role.id, shopId, ...extra });
};
