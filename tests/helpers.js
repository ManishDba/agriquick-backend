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
import Brand from "../src/modules/brands/models/brand.model.js";
import Supplier from "../src/modules/suppliers/models/supplier.model.js";
import SupplierTransaction from "../src/modules/suppliers/models/supplierTransaction.model.js";
import { Product, ProductImage } from "../src/modules/products/models/index.js";
import { StockItem, StockMovement, InventorySetting } from "../src/modules/inventory/models/index.js";
import { PurchaseOrder, PurchaseOrderItem, PurchaseReceipt, PurchaseReceiptItem, PurchasePayment } from "../src/modules/purchases/models/index.js";

export const DOMAIN = "@agriquick.test";
export { sequelize, User, Role, Permission, OtpCode, Shop, Category, Brand, Supplier, createOtp };

export const cleanup = async () => {
  await OtpCode.destroy({ where: { identifier: { [Op.like]: `%${DOMAIN}` } } });
  await User.destroy({ where: { email: { [Op.like]: `%${DOMAIN}` } } });
  const testShops = await Shop.findAll({ where: { slug: { [Op.like]: "test-shop-%" } } });
  // Test purchases (test shops ki): stock/suppliers/products se PEHLE (RESTRICT)
  const testPos = await PurchaseOrder.findAll({ where: { shopId: testShops.map((s) => s.id) }, attributes: ["id"] });
  const poIds = testPos.map((p) => p.id);
  const receiptIds = (await PurchaseReceipt.findAll({ where: { purchaseOrderId: poIds }, attributes: ["id"] })).map((r) => r.id);
  await PurchaseReceiptItem.destroy({ where: { receiptId: receiptIds } });
  await PurchaseReceipt.destroy({ where: { id: receiptIds } });
  await PurchasePayment.destroy({ where: { purchaseOrderId: poIds } });
  await PurchaseOrderItem.destroy({ where: { purchaseOrderId: poIds } });
  await PurchaseOrder.destroy({ where: { id: poIds } });
  // Test stock (test shops ka, ya test products ka): products se PEHLE (RESTRICT)
  const testStockWhere = {
    [Op.or]: [
      { shopId: testShops.map((s) => s.id) },
      { productId: { [Op.in]: sequelize.literal(`(SELECT id FROM products WHERE slug LIKE 'test-%')`) } },
    ],
  };
  await StockMovement.destroy({ where: testStockWhere });
  await StockItem.destroy({ where: testStockWhere });
  await InventorySetting.destroy({ where: { shopId: testShops.map((s) => s.id) } });
  // Test products (naam "Test ..." ya test shop ke): variants/images/daam cascade se; image files hatao
  const testProducts = await Product.findAll({
    where: { [Op.or]: [{ slug: { [Op.like]: "test-%" } }, { shopId: testShops.map((s) => s.id) }] }, // categories/brands se PEHLE (RESTRICT)
    include: [{ model: ProductImage, as: "images" }],
  });
  for (const p of testProducts) for (const img of p.images) await removeFile(img.imageKey);
  await Product.destroy({ where: { id: testProducts.map((p) => p.id) } });
  // Test categories (naam "Test ..." ya test shop ki): pehle parent hatao (RESTRICT), phir image + row
  const testCats = {
    [Op.or]: [{ slug: { [Op.like]: "test-%" } }, { shopId: testShops.map((s) => s.id) }],
  };
  for (const c of await Category.findAll({ where: testCats })) await removeFile(c.imageKey);
  await Category.update({ parentId: null }, { where: testCats });
  await Category.destroy({ where: testCats });
  // Test brands (naam "Test ..." ya test shop ke)
  const testBrands = { [Op.or]: [{ slug: { [Op.like]: "test-%" } }, { shopId: testShops.map((s) => s.id) }] };
  for (const b of await Brand.findAll({ where: testBrands })) await removeFile(b.logoKey);
  await Brand.destroy({ where: testBrands });
  // Test suppliers (test shops ke): pehle khata, phir supplier (RESTRICT)
  const testSuppliers = await Supplier.findAll({ where: { shopId: testShops.map((s) => s.id) }, attributes: ["id"] });
  await SupplierTransaction.destroy({ where: { supplierId: testSuppliers.map((s) => s.id) } });
  await Supplier.destroy({ where: { id: testSuppliers.map((s) => s.id) } });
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
