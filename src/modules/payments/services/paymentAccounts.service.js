// Shop ke paisa lene ke khate (UPI / bank / cash counter) + account-wise hisaab.
// Sambhalna: Super Admin (koi bhi shop) ya shop staff jiske paas payment.manage (sirf apni shop). Dekhna: payment.view.
import { Op } from "sequelize";
import sequelize from "../../../config/db.js";
import AppError from "../../../core/AppError.js";
import { Shop } from "../../shops/index.js";
import { isPlatform } from "../../authentication/index.js";
import { Payment, PaymentAccount } from "../models/index.js";
import { ACCOUNT_TYPES, METHOD_ACCOUNT_TYPE } from "../models/paymentAccount.model.js";

const money = (v) => Math.round(Number(v || 0) * 100) / 100;
const notFound = () => new AppError("Account not found", 404, { code: "ACCOUNT_NOT_FOUND" });
const forbidden = () => new AppError("You do not have permission to do this", 403, { code: "PERMISSION_DENIED" });

/** actor is shop ke khate dekh / badal sakta hai? */
export const assertShopPaymentAccess = (actor, shopId, permission) => {
  if (actor.role?.scope === "self") throw forbidden(); // grahak ke paas payment.view hai, par shop ke khate nahi
  if (!actor.permissions.includes(permission)) throw forbidden();
  if (!isPlatform(actor) && Number(actor.shopId) !== Number(shopId)) throw forbidden();
};

const shopOrFail = async (shopId) => {
  const shop = await Shop.findByPk(shopId, { attributes: ["id", "name"] });
  if (!shop) throw new AppError("Shop not found", 404, { code: "SHOP_NOT_FOUND" });
  return shop;
};

/** Khata number dikhane ke liye: sirf aakhri 4 */
const maskAccount = (n) => (n ? `••••${String(n).slice(-4)}` : null);

const serialize = (a, { full = false } = {}) => ({
  id: a.id,
  shopId: a.shopId,
  type: a.type,
  label: a.label,
  upiId: a.upiId,
  holderName: a.holderName,
  bankName: a.bankName,
  accountNumber: full ? a.accountNumber : maskAccount(a.accountNumber),
  accountNumberMasked: maskAccount(a.accountNumber),
  ifsc: a.ifsc,
  isDefault: a.isDefault,
  status: a.status,
});

/** Staff ke payment form ke liye shop ke chalu khate (kis khate mein aaya) */
export const listActiveAccounts = async (shopId) =>
  (await PaymentAccount.findAll({ where: { shopId, status: "active" }, order: [["isDefault", "DESC"], ["label", "ASC"]] })).map((a) => ({
    id: a.id,
    type: a.type,
    label: a.label,
    upiId: a.upiId,
    isDefault: a.isDefault,
    accountNumber: maskAccount(a.accountNumber),
  }));

/** Khate + chuni tareekh mein har khate ka hisaab (aaya, wapas, net). Online / udhaar / bina khata alag panktiyon mein */
export const listAccounts = async (actor, { shopId: raw, from, to }) => {
  const shopId = Number(raw || actor.shopId);
  assertShopPaymentAccess(actor, shopId, "payment.view");
  const shop = await shopOrFail(shopId);
  const canManage = actor.permissions.includes("payment.manage");
  const accounts = await PaymentAccount.findAll({ where: { shopId }, order: [["type", "ASC"], ["isDefault", "DESC"], ["label", "ASC"]] });
  const dateWhere = from || to ? { paymentDate: { ...(from ? { [Op.gte]: from } : {}), ...(to ? { [Op.lte]: to } : {}) } } : {};
  const rows = await Payment.findAll({
    where: { shopId, status: "SUCCESS", ...dateWhere },
    attributes: ["accountId", "method", "type", [sequelize.fn("SUM", sequelize.col("amount")), "amount"], [sequelize.fn("COUNT", sequelize.col("id")), "count"]],
    group: ["accountId", "method", "type"],
    raw: true,
  });
  const totals = new Map();
  const add = (key, r) => {
    const t = totals.get(key) || { received: 0, refunded: 0, count: 0 };
    if (r.type === "refund") t.refunded = money(t.refunded + Number(r.amount));
    else {
      t.received = money(t.received + Number(r.amount));
      t.count += Number(r.count);
    }
    totals.set(key, t);
  };
  for (const r of rows) add(r.accountId ? `a${r.accountId}` : r.method === "ONLINE" ? "ONLINE" : r.method === "UDHAAR" ? "UDHAAR" : "NONE", r);
  const withTotals = (key) => {
    const t = totals.get(key) || { received: 0, refunded: 0, count: 0 };
    return { ...t, net: money(t.received - t.refunded) };
  };
  return {
    shop: { id: shop.id, name: shop.name },
    canManage,
    accounts: accounts.map((a) => ({ ...serialize(a, { full: canManage }), totals: withTotals(`a${a.id}`) })),
    // Khate ke bina: online gateway, udhaar (khata), purane / bina khate wale
    others: ["ONLINE", "UDHAAR", "NONE"].map((key) => ({ key, totals: withTotals(key) })).filter((o) => o.totals.count || o.totals.refunded),
  };
};

const fieldError = (errors) => {
  const err = new AppError("Please correct the highlighted fields", 400, { code: "VALIDATION_ERROR" });
  err.details = errors;
  return err;
};

/** Ek type ka default: ek hi. Naya default -> baaki hatao; default band -> agla chalu default */
const fixDefaults = async (shopId, type, preferId, transaction) => {
  const active = await PaymentAccount.findAll({ where: { shopId, type, status: "active" }, order: [["isDefault", "DESC"], ["id", "ASC"]], transaction });
  const chosen = active.find((a) => a.id === preferId) || active.find((a) => a.isDefault) || active[0];
  await PaymentAccount.update({ isDefault: false }, { where: { shopId, type, isDefault: true, ...(chosen ? { id: { [Op.ne]: chosen.id } } : {}) }, transaction });
  if (chosen && !chosen.isDefault) await chosen.update({ isDefault: true }, { transaction });
};

const checkFields = (type, v) => {
  const errors = {};
  if (type === "UPI" && !v.upiId) errors.upiId = "UPI_ID_REQUIRED";
  if (type === "BANK") {
    if (!v.accountNumber) errors.accountNumber = "ACCOUNT_NUMBER_REQUIRED";
    if (!v.ifsc) errors.ifsc = "IFSC_REQUIRED";
  }
  return errors;
};

export const createAccount = async (actor, shopId, data) => {
  assertShopPaymentAccess(actor, shopId, "payment.manage");
  await shopOrFail(shopId);
  const errors = checkFields(data.type, data);
  if (Object.keys(errors).length) throw fieldError(errors);
  const id = await sequelize.transaction(async (transaction) => {
    const row = await PaymentAccount.create({ ...data, shopId, status: "active", createdBy: actor.id }, { transaction });
    await fixDefaults(shopId, row.type, data.isDefault ? row.id : null, transaction);
    return row.id;
  });
  return serialize(await PaymentAccount.findByPk(id), { full: true });
};

const findManaged = async (actor, accountId, transaction) => {
  const row = await PaymentAccount.findByPk(accountId, { transaction, lock: transaction?.LOCK.UPDATE });
  if (!row) throw notFound();
  assertShopPaymentAccess(actor, row.shopId, "payment.manage");
  return row;
};

export const updateAccount = async (actor, accountId, data) => {
  const id = await sequelize.transaction(async (transaction) => {
    const row = await findManaged(actor, accountId, transaction);
    const merged = { ...row.get({ plain: true }), ...data };
    const errors = checkFields(row.type, merged);
    if (Object.keys(errors).length) throw fieldError(errors);
    const { type: _ignored, isDefault, ...changes } = data; // type nahi badalta
    await row.update(changes, { transaction });
    if (isDefault === true) await fixDefaults(row.shopId, row.type, row.id, transaction);
    else if (data.status) await fixDefaults(row.shopId, row.type, null, transaction);
    return row.id;
  });
  return serialize(await PaymentAccount.findByPk(id), { full: true });
};

/** Mitana: kisi bhugtan mein nahi laga to hata do, warna band (itihaas bacha rahe) */
export const removeAccount = async (actor, accountId) =>
  sequelize.transaction(async (transaction) => {
    const row = await findManaged(actor, accountId, transaction);
    const used = await Payment.count({ where: { accountId: row.id }, transaction });
    if (used) await row.update({ status: "inactive", isDefault: false }, { transaction });
    else await row.destroy({ transaction });
    await fixDefaults(row.shopId, row.type, null, transaction);
    return { removed: !used, deactivated: Boolean(used) };
  });

/**
 * Bhugtan darj karte waqt khata: diya hua (isi shop ka, chalu, sahi type) ya us type ka default.
 * UDHAAR / ONLINE ke liye khata nahi (null).
 */
export const resolvePaymentAccount = async ({ shopId, method, accountId }, transaction) => {
  const type = METHOD_ACCOUNT_TYPE[method];
  if (!type) {
    if (accountId) throw fieldError({ accountId: "ACCOUNT_NOT_FOR_METHOD" });
    return null;
  }
  if (accountId) {
    const row = await PaymentAccount.findOne({ where: { id: accountId, shopId, status: "active" }, transaction });
    if (!row) throw fieldError({ accountId: "ACCOUNT_INVALID" });
    if (row.type !== type) throw fieldError({ accountId: "ACCOUNT_NOT_FOR_METHOD" });
    return row.id;
  }
  const def = await PaymentAccount.findOne({ where: { shopId, type, status: "active", isDefault: true }, attributes: ["id"], transaction });
  return def?.id ?? null;
};

/** Grahak ko dikhne wala UPI: default chalu UPI khata */
export const defaultUpiAccount = async (shopId) => {
  const row = await PaymentAccount.findOne({ where: { shopId, type: "UPI", status: "active", isDefault: true } });
  return row ? { id: row.upiId, name: row.holderName || row.label } : null;
};

export { ACCOUNT_TYPES };
