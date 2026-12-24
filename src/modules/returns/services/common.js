// Dono tarah ki wapsi ke common niyam: kaun dekhe / kare, shop ka switch, number, duplicate.
import { Op, QueryTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import AppError from "../../../core/AppError.js";
import { isPlatform } from "../../authentication/index.js";
import { Shop, resolveActorShop } from "../../shops/index.js";
import { ShopReturnSetting } from "../models/index.js";

export const notFound = () => new AppError("Return not found", 404, { code: "RETURN_NOT_FOUND" });
export const fieldError = (status, code, path, params) => {
  const err = new AppError(code, status, { code, params });
  err.details = { [path]: code };
  return err;
};
export const escapeLike = (text) => text.replace(/[%_\\]/g, "\\$&");

/** Platform: sab (ya ?shopId=); shop staff: hamesha apni. Grahak yahan tak aata hi nahi (return.* permission) */
export const shopWhere = (actor, shopId = null) => {
  if (isPlatform(actor)) return shopId ? { shopId } : {};
  if (actor.role.scope !== "shop" || !actor.shopId) throw notFound();
  return { shopId: Number(actor.shopId) };
};

export const dateRange = (from, to) => (from || to ? { returnDate: { ...(from ? { [Op.gte]: from } : {}), ...(to ? { [Op.lte]: to } : {}) } } : {});
export const pagination = (page, limit, total) => ({ page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) });

/** id pehle -> SR-00012 / PR-00003 (table ka naam yahin ke code se, bahar se nahi) */
export const nextNumber = async (table, prefix, transaction) => {
  const [{ id }] = await sequelize.query(`SELECT nextval(pg_get_serial_sequence('${table}', 'id'))::int AS id`, { type: QueryTypes.SELECT, transaction });
  return { id, number: `${prefix}-${String(id).padStart(5, "0")}` };
};

// ---------- shop ka switch ----------
const DEFAULTS = { salesEnabled: true, purchaseEnabled: true };
export const loadSettings = async (shopId, transaction) => {
  const row = await ShopReturnSetting.findOne({ where: { shopId }, transaction });
  return row ? { salesEnabled: row.salesEnabled, purchaseEnabled: row.purchaseEnabled } : { ...DEFAULTS };
};

/** kind: "sales" | "purchase" */
export const assertEnabled = async (shopId, kind, transaction) => {
  const settings = await loadSettings(shopId, transaction);
  if (!settings[`${kind}Enabled`]) throw new AppError("Returns are turned off for this shop", 409, { code: kind === "sales" ? "SALES_RETURN_OFF" : "PURCHASE_RETURN_OFF" });
};

export const getSettings = async (actor, rawShopId) => {
  const shopId = await resolveActorShop(actor, rawShopId);
  const shop = await Shop.findByPk(shopId, { attributes: ["id", "name"] });
  return { shop: { id: shop.id, name: shop.name }, ...(await loadSettings(shopId)) };
};

export const saveSettings = async (actor, { shopId: rawShopId, ...changes }) => {
  const shopId = await resolveActorShop(actor, rawShopId);
  await sequelize.transaction(async (transaction) => {
    await Shop.findByPk(shopId, { attributes: ["id"], lock: transaction.LOCK.UPDATE, transaction }); // ek saath do save -> ek hi row
    const row = await ShopReturnSetting.findOne({ where: { shopId }, transaction });
    if (row) await row.update({ ...changes, updatedBy: actor.id }, { transaction });
    else await ShopReturnSetting.create({ shopId, ...DEFAULTS, ...changes, updatedBy: actor.id }, { transaction });
  });
  return getSettings(actor, shopId);
};
