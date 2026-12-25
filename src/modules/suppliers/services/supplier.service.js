import { Op } from "sequelize";
import { today } from "../../../core/validation.js";
import sequelize from "../../../config/db.js";
import Supplier from "../models/supplier.model.js";
import SupplierTransaction, { TRANSACTION_TYPES } from "../models/supplierTransaction.model.js";
import { Shop } from "../../shops/index.js";
import { isPlatform, canAccessShop } from "../../authentication/index.js";
import AppError from "../../../core/AppError.js";

// Suppliers hamesha kisi shop ke:
//   platform (SUPER_ADMIN) -> sab shops ke; banate waqt shop chunni zaroori
//   shop (SHOP_ADMIN)      -> sirf apni shop ke (doosri shop ka "nahi mila")
// Hisaab (ledger) supplier_transactions mein; outstanding wahi se nikalta hai.

const notFound = () => new AppError("Supplier not found", 404, { code: "SUPPLIER_NOT_FOUND" });
const escapeLike = (text) => text.replace(/[%_\\]/g, "\\$&");
const money = (v) => Math.round(Number(v || 0) * 100) / 100;

// Har supplier ke ledger ka jod (ek query; "Supplier" alias wali list ke saath)
const SUMS = {
  purchases: `COALESCE((SELECT SUM(t.amount) FROM supplier_transactions t WHERE t.supplier_id = "Supplier"."id" AND t.type = 'purchase'), 0)`,
  payments: `COALESCE((SELECT SUM(t.amount) FROM supplier_transactions t WHERE t.supplier_id = "Supplier"."id" AND t.type = 'payment'), 0)`,
  returns: `COALESCE((SELECT SUM(t.amount) FROM supplier_transactions t WHERE t.supplier_id = "Supplier"."id" AND t.type = 'return'), 0)`,
  adjustments: `COALESCE((SELECT SUM(t.amount) FROM supplier_transactions t WHERE t.supplier_id = "Supplier"."id" AND t.type = 'adjustment'), 0)`,
};
const OUTSTANDING_SQL = `("Supplier"."opening_balance" + ${SUMS.purchases} - ${SUMS.payments} - ${SUMS.returns} + ${SUMS.adjustments})`;
const LAST_PURCHASE_SQL = `(SELECT MAX(t.entry_date) FROM supplier_transactions t WHERE t.supplier_id = "Supplier"."id" AND t.type = 'purchase')`;

const balanceAttributes = [
  [sequelize.literal(SUMS.purchases), "totalPurchases"],
  [sequelize.literal(SUMS.payments), "totalPayments"],
  [sequelize.literal(SUMS.returns), "totalReturns"],
  [sequelize.literal(SUMS.adjustments), "totalAdjustments"],
  [sequelize.literal(OUTSTANDING_SQL), "outstanding"],
  [sequelize.literal(LAST_PURCHASE_SQL), "lastPurchaseDate"],
];

const withShop = [{ model: Shop, as: "shop", attributes: ["id", "name"] }];

const serialize = (s) => ({
  id: s.id,
  shopId: s.shopId,
  shop: s.shop ? { id: s.shop.id, name: s.shop.name } : null,
  name: s.name,
  contactPerson: s.contactPerson,
  phone: s.phone,
  email: s.email,
  address: s.address,
  city: s.city,
  state: s.state,
  pincode: s.pincode,
  gstNumber: s.gstNumber,
  notes: s.notes,
  status: s.status,
  // Hisaab (rupaye)
  balance: {
    openingBalance: money(s.openingBalance),
    totalPurchases: money(s.get("totalPurchases")),
    totalPayments: money(s.get("totalPayments")),
    totalReturns: money(s.get("totalReturns")),
    totalAdjustments: money(s.get("totalAdjustments")),
    outstanding: money(s.get("outstanding")), // > 0: shop ko supplier ko dena hai
    lastPurchaseDate: s.get("lastPurchaseDate") || null,
  },
  createdAt: s.createdAt,
  updatedAt: s.updatedAt,
});

/** Actor ke scope mein ho to supplier (hisaab ke saath), warna 404 */
const findAccessible = async (actor, id) => {
  const supplier = await Supplier.findByPk(id, { attributes: { include: balanceAttributes }, include: withShop });
  if (!supplier || !canAccessShop(actor, supplier.shopId)) throw notFound();
  return supplier;
};

/** Ek shop mein ek naam (chhote-bade barabar) aur ek GST ka ek hi supplier */
const assertUnique = async ({ name, gstNumber }, shopId, exceptId) => {
  const notSelf = exceptId ? { id: { [Op.ne]: exceptId } } : {};
  if (name && (await Supplier.findOne({ where: { shopId, name: { [Op.iLike]: escapeLike(name) }, ...notSelf }, attributes: ["id"] }))) {
    throw new AppError("A supplier with this name already exists in this shop", 409, { code: "SUPPLIER_EXISTS" });
  }
  if (gstNumber && (await Supplier.findOne({ where: { shopId, gstNumber, ...notSelf }, attributes: ["id"] }))) {
    throw new AppError("Another supplier in this shop has this GST number", 409, { code: "SUPPLIER_GST_TAKEN" });
  }
};

// ---------- APIs ----------
export const listSuppliers = async (actor, { search, status, shopId, outstandingOnly, page = 1, limit = 20 }) => {
  const where = { [Op.and]: [] };
  if (isPlatform(actor)) {
    if (shopId) where.shopId = shopId;
  } else {
    where.shopId = actor.shopId;
  }
  if (status) where.status = status;
  if (search) {
    const like = { [Op.iLike]: `%${escapeLike(search)}%` };
    where[Op.and].push({
      [Op.or]: [{ name: like }, { contactPerson: like }, { phone: like }, { gstNumber: like }, { city: like }],
    });
  }
  if (outstandingOnly) where[Op.and].push(sequelize.literal(`${OUTSTANDING_SQL} > 0`));

  const { rows, count } = await Supplier.findAndCountAll({
    where,
    attributes: { include: balanceAttributes },
    include: withShop,
    order: [["name", "ASC"], ["id", "ASC"]],
    limit,
    offset: (page - 1) * limit,
  });
  return {
    suppliers: rows.map(serialize),
    pagination: { page, limit, total: count, pages: Math.max(1, Math.ceil(count / limit)) },
  };
};

export const getSupplier = async (actor, id) => serialize(await findAccessible(actor, id));

export const createSupplier = async (actor, data) => {
  let shopId = Number(actor.shopId);
  if (isPlatform(actor)) {
    shopId = data.shopId;
    if (!shopId) throw new AppError("Please choose a shop", 400, { code: "SHOP_REQUIRED" });
    if (!(await Shop.findByPk(shopId))) throw new AppError("Shop not found", 400, { code: "SHOP_NOT_FOUND" });
  }
  await assertUnique(data, shopId);
  const { shopId: _ignored, ...fields } = data; // eslint-disable-line no-unused-vars
  const supplier = await Supplier.create({ ...fields, shopId });
  return getSupplier(actor, supplier.id);
};

export const updateSupplier = async (actor, id, changes) => {
  const supplier = await findAccessible(actor, id);
  await assertUnique(
    {
      name: changes.name !== undefined && changes.name.toLowerCase() !== supplier.name.toLowerCase() ? changes.name : null,
      gstNumber: changes.gstNumber,
    },
    supplier.shopId,
    supplier.id
  );
  await supplier.update(changes);
  return getSupplier(actor, supplier.id);
};

/** Delete nahi: band karo (hisaab bacha rahe). Band supplier se nayi kharid nahi. */
export const setSupplierStatus = async (actor, id, status) => {
  const supplier = await findAccessible(actor, id);
  await supplier.update({ status });
  return getSupplier(actor, supplier.id);
};

export const listTransactions = async (actor, id, { type, page = 1, limit = 20 }) => {
  const supplier = await findAccessible(actor, id);
  const where = { supplierId: supplier.id, ...(type ? { type } : {}) };
  const { rows, count } = await SupplierTransaction.findAndCountAll({
    where,
    order: [["entryDate", "DESC"], ["id", "DESC"]],
    limit,
    offset: (page - 1) * limit,
  });
  return {
    transactions: rows.map((t) => ({
      id: t.id,
      type: t.type,
      amount: money(t.amount),
      entryDate: t.entryDate,
      referenceType: t.referenceType,
      referenceId: t.referenceId,
      referenceNo: t.referenceNo,
      note: t.note,
      createdAt: t.createdAt,
    })),
    pagination: { page, limit, total: count, pages: Math.max(1, Math.ceil(count / limit)) },
  };
};

// ---------- Aage ke modules ke liye (purchases, payments) ----------
/**
 * Supplier ke khate mein entry. Purchases/payments module apni transaction ke andar bulaye:
 *   await recordSupplierTransaction({ supplierId, type: "purchase", amount: 12500, referenceType: "purchase_order",
 *                                     referenceId: po.id, referenceNo: "PO-0012", createdBy: req.user.id }, { transaction })
 * Niyam: supplier hona chahiye; band supplier se nayi kharid nahi; amount > 0 (adjustment + ya -, 0 nahi).
 */
export const recordSupplierTransaction = async (entry, { transaction } = {}) => {
  const { supplierId, type, amount, entryDate, referenceType, referenceId, referenceNo, note, createdBy } = entry;
  if (!TRANSACTION_TYPES.includes(type)) throw new AppError("Invalid transaction type", 400, { code: "TRANSACTION_TYPE_INVALID" });
  const value = money(amount);
  if (!Number.isFinite(value) || value === 0 || (type !== "adjustment" && value < 0)) {
    throw new AppError("Invalid amount", 400, { code: "AMOUNT_INVALID" });
  }
  const supplier = await Supplier.findByPk(supplierId, { transaction });
  if (!supplier) throw notFound();
  if (type === "purchase" && supplier.status !== "active") {
    throw new AppError("This supplier is inactive", 400, { code: "SUPPLIER_INACTIVE" });
  }
  return SupplierTransaction.create(
    {
      supplierId: supplier.id,
      shopId: supplier.shopId,
      type,
      amount: value,
      entryDate: entryDate || today(),
      referenceType,
      referenceId,
      referenceNo,
      note,
      createdBy,
    },
    { transaction }
  );
};
