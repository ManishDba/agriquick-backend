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
import { StockItem, StockBatch, StockMovement, InventorySetting } from "../src/modules/inventory/models/index.js";
import { Order } from "../src/modules/orders/models/index.js";
import { Invoice, InvoiceCounter } from "../src/modules/invoices/models/index.js";
import { Payment, PaymentWebhookEvent } from "../src/modules/payments/models/index.js";
import { KhataAccount, KhataEntry, KhataOnlinePayment } from "../src/modules/khata/models/index.js";
import { Reminder } from "../src/modules/collections/models/index.js";
import { DeliveryPartner } from "../src/modules/delivery/models/index.js";
import { removeProofFiles } from "../src/modules/delivery/services/proof.service.js";
import { NotificationDelivery } from "../src/modules/notifications/models/index.js";
import { removeReviewFiles } from "../src/modules/reviews/services/review.service.js";
import { PurchaseOrder, PurchaseOrderItem, PurchaseReceipt, PurchaseReceiptItem, PurchasePayment } from "../src/modules/purchases/models/index.js";
import { SalesReturn, PurchaseReturn } from "../src/modules/returns/models/index.js";

export const DOMAIN = "@agriquick.test";
export { sequelize, User, Role, Permission, OtpCode, Shop, Category, Brand, Supplier, createOtp };

export const cleanup = async () => {
  const testUsersSql = sequelize.literal(`(SELECT id FROM users WHERE email LIKE '%${DOMAIN}')`);
  const testShopsSql = sequelize.literal("(SELECT id FROM shops WHERE slug LIKE 'test-shop-%')");
  // Test ke audit logs (append-only table: sirf yahi raasta - SET LOCAL purge, DB trigger isi ko maanta hai)
  await sequelize.transaction(async (t) => {
    await sequelize.query("SET LOCAL agriquick.audit_purge = 'on'", { transaction: t });
    await sequelize.query(
      `DELETE FROM audit_logs WHERE shop_id IN (SELECT id FROM shops WHERE slug LIKE 'test-shop-%') OR user_id IN (SELECT id FROM users WHERE email LIKE '%${DOMAIN}') OR summary LIKE '%${DOMAIN}%'`,
      { transaction: t }
    );
  });
  // Test khata (test shops / test customers ke): entries -> accounts; payments/orders/users/shops se PEHLE (RESTRICT)
  const testAccounts = { [Op.or]: [{ shopId: { [Op.in]: testShopsSql } }, { customerId: { [Op.in]: testUsersSql } }] };
  const accountIds = (await KhataAccount.findAll({ where: testAccounts, attributes: ["id"] })).map((a) => a.id);
  // Test shops ki delivery proof files (private storage; DB rows order ke saath cascade -> orders se PEHLE)
  await removeProofFiles({ shopId: { [Op.in]: testShopsSql } });
  // Test reviews ki tasveer files (rows order / product / user ke saath cascade)
  await removeReviewFiles({ [Op.or]: [{ shopId: { [Op.in]: testShopsSql } }, { customerId: { [Op.in]: testUsersSql } }] });
  await Reminder.destroy({ where: { [Op.or]: [{ shopId: { [Op.in]: testShopsSql } }, { accountId: accountIds }] } }); // khate se PEHLE
  await KhataOnlinePayment.destroy({ where: { accountId: accountIds } });
  await KhataEntry.update({ reversalOfId: null }, { where: { accountId: accountIds } });
  await KhataEntry.destroy({ where: { accountId: accountIds } });
  await KhataAccount.destroy({ where: { id: accountIds } });
  // Test payments: pehle refunds (payment ka RESTRICT), phir payments; orders se PEHLE
  const testPayments = { [Op.or]: [{ customerId: { [Op.in]: testUsersSql } }, { shopId: { [Op.in]: testShopsSql } }] };
  // Test webhook events (event id TEST_ / test shop / test payment ke) - payments se PEHLE
  await PaymentWebhookEvent.destroy({
    where: {
      [Op.or]: [
        { eventId: { [Op.like]: "TEST\\_%" } },
        { shopId: { [Op.in]: testShopsSql } },
        { paymentId: { [Op.in]: sequelize.literal("(SELECT id FROM payments WHERE shop_id IN (SELECT id FROM shops WHERE slug LIKE 'test-shop-%'))") } },
      ],
    },
  });
  await Payment.destroy({ where: { ...testPayments, type: "refund" } });
  await Payment.destroy({ where: testPayments });
  // Test maal wapsi (lines cascade): payments ke BAAD, invoices / orders / purchases se PEHLE (RESTRICT)
  await SalesReturn.destroy({ where: { [Op.or]: [{ shopId: { [Op.in]: testShopsSql } }, { orderId: { [Op.in]: sequelize.literal(`(SELECT id FROM orders WHERE customer_id IN (SELECT id FROM users WHERE email LIKE '%${DOMAIN}'))`) } }] } });
  await PurchaseReturn.destroy({ where: { shopId: { [Op.in]: testShopsSql } } });
  // Test invoices (lines cascade) + counters: orders/shops se PEHLE (RESTRICT)
  await Invoice.destroy({ where: { [Op.or]: [{ customerId: { [Op.in]: testUsersSql } }, { shopId: { [Op.in]: testShopsSql } }] } });
  await InvoiceCounter.destroy({ where: { shopId: { [Op.in]: testShopsSql } } });
  // Test orders (test customers / test shops ke): users, shops, products se PEHLE (RESTRICT). Lines + itihaas cascade.
  await Order.destroy({
    where: {
      [Op.or]: [
        { customerId: { [Op.in]: sequelize.literal(`(SELECT id FROM users WHERE email LIKE '%${DOMAIN}')`) } },
        { shopId: { [Op.in]: sequelize.literal("(SELECT id FROM shops WHERE slug LIKE 'test-shop-%')") } },
      ],
    },
  });
  // Test delivery partners ki photo files (profile user ke saath cascade se hatti hai, file nahi)
  for (const p of await DeliveryPartner.findAll({ where: { userId: { [Op.in]: testUsersSql }, photoKey: { [Op.ne]: null } } })) await removeFile(p.photoKey);
  await OtpCode.destroy({ where: { identifier: { [Op.like]: `%${DOMAIN}` } } });
  // Outbox: test shops ki + test emails ke OTP (naye signup: user row nahi, isliye cascade nahi)
  await NotificationDelivery.destroy({ where: { [Op.or]: [{ shopId: { [Op.in]: testShopsSql } }, { recipient: { [Op.like]: `%${DOMAIN}` } }] } });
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
  await StockBatch.destroy({ where: testStockWhere });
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
