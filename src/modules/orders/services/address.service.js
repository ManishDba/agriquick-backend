import sequelize from "../../../config/db.js";
import AppError from "../../../core/AppError.js";
import { CustomerAddress } from "../models/index.js";
import { LIMITS } from "../config/order.options.js";

// Customer ki address book (sirf apni). Pehla pata apne aap default; default ek hi (transaction mein).
const MAX_ADDRESSES = LIMITS.addresses || 10;
const notFound = () => new AppError("Address not found", 404, { code: "ADDRESS_NOT_FOUND" });
const FIELDS = ["label", "name", "phone", "address", "landmark", "city", "state", "pincode"];
const serialize = (a) => ({ id: a.id, ...Object.fromEntries(FIELDS.map((f) => [f, a[f] ?? null])), isDefault: a.isDefault });

export const listAddresses = async (actor) => {
  const rows = await CustomerAddress.findAll({ where: { userId: actor.id }, order: [["isDefault", "DESC"], ["updatedAt", "DESC"]] });
  return rows.map(serialize);
};

const clearDefault = (userId, transaction) => CustomerAddress.update({ isDefault: false }, { where: { userId, isDefault: true }, transaction });

export const createAddress = async (actor, { isDefault, ...data }) =>
  sequelize.transaction(async (transaction) => {
    const count = await CustomerAddress.count({ where: { userId: actor.id }, transaction });
    if (count >= MAX_ADDRESSES) throw new AppError("Too many saved addresses", 409, { code: "ADDRESS_LIMIT", params: { max: MAX_ADDRESSES } });
    const makeDefault = isDefault || count === 0;
    if (makeDefault) await clearDefault(actor.id, transaction);
    return serialize(await CustomerAddress.create({ ...data, userId: actor.id, isDefault: makeDefault }, { transaction }));
  });

export const updateAddress = async (actor, id, { isDefault, ...data }) =>
  sequelize.transaction(async (transaction) => {
    const a = await CustomerAddress.findOne({ where: { id, userId: actor.id }, transaction, lock: transaction.LOCK.UPDATE });
    if (!a) throw notFound();
    if (isDefault) await clearDefault(actor.id, transaction);
    await a.update({ ...data, ...(isDefault ? { isDefault: true } : {}) }, { transaction });
    return serialize(a);
  });

export const deleteAddress = async (actor, id) =>
  sequelize.transaction(async (transaction) => {
    const a = await CustomerAddress.findOne({ where: { id, userId: actor.id }, transaction, lock: transaction.LOCK.UPDATE });
    if (!a) throw notFound();
    await a.destroy({ transaction });
    if (a.isDefault) {
      const next = await CustomerAddress.findOne({ where: { userId: actor.id }, order: [["updatedAt", "DESC"]], transaction });
      if (next) await next.update({ isDefault: true }, { transaction });
    }
    return { deleted: true };
  });
