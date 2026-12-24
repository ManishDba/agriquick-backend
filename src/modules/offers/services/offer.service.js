import { Op, UniqueConstraintError } from "sequelize";
import AppError from "../../../core/AppError.js";
import { isFeatureEnabledFor } from "../../../config/features.js";
import { isPlatform } from "../../authentication/index.js";
import { Shop } from "../../shops/index.js";
import { todayInIndia } from "../../invoices/services/invoiceMath.js";
import Offer from "../models/offer.model.js";

// Offers sambhalna: super admin sab (platform-wide + kisi bhi shop ke), shop admin sirf apni shop ke.
// Customer: chalu offers (platform-wide + us shop ke). Haalat tareekh se: scheduled / active / expired / inactive.

const money = (v) => (v === null || v === undefined ? null : Math.round(Number(v) * 100) / 100);
const notFound = () => new AppError("Offer not found", 404, { code: "OFFER_NOT_FOUND" });
const canManage = (actor) => isPlatform(actor) || (actor.role.scope === "shop" && actor.permissions.includes("offer.manage"));

export const stateOf = (o, today = todayInIndia()) => (!o.active ? "inactive" : o.startsAt > today ? "scheduled" : o.endsAt < today ? "expired" : "active");

const serialize = (o) => ({
  id: o.id,
  shop: o.shopId ? { id: o.shopId, name: o.shop?.name || null } : null,
  title: o.title,
  description: o.description,
  code: o.code,
  discountType: o.discountType,
  discountValue: money(o.discountValue),
  minOrderAmount: money(o.minOrderAmount),
  maxDiscount: money(o.maxDiscount),
  startsAt: o.startsAt,
  endsAt: o.endsAt,
  active: o.active,
  state: stateOf(o),
  createdAt: o.createdAt,
});
const include = [{ model: Shop, as: "shop", attributes: ["id", "name"] }];

const STATE_WHERE = (state, today) =>
  ({
    active: { active: true, startsAt: { [Op.lte]: today }, endsAt: { [Op.gte]: today } },
    scheduled: { active: true, startsAt: { [Op.gt]: today } },
    expired: { active: true, endsAt: { [Op.lt]: today } },
    inactive: { active: false },
  })[state];

export const listOffers = async (actor, { shopId, scope, state, search, page = 1, limit = 20 }) => {
  if (!canManage(actor)) throw new AppError("You do not have permission to do this", 403, { code: "PERMISSION_DENIED" });
  const where = {};
  if (isPlatform(actor)) {
    if (scope === "platform") where.shopId = null;
    else if (shopId) where.shopId = shopId;
  } else where.shopId = actor.shopId;
  if (state) Object.assign(where, STATE_WHERE(state, todayInIndia()));
  if (search) {
    const like = { [Op.iLike]: `%${search.replace(/[%_\\]/g, "\\$&")}%` };
    where[Op.or] = [{ title: like }, { code: like }];
  }
  const { rows, count } = await Offer.findAndCountAll({ where, include, order: [["createdAt", "DESC"], ["id", "DESC"]], limit, offset: (page - 1) * limit });
  return { offers: rows.map(serialize), pagination: { page, limit, total: count, pages: Math.max(1, Math.ceil(count / limit)) } };
};

/** Customer / sab: is shop mein abhi chalu offers (platform-wide + shop ke) */
export const activeOffers = async (actor, { shopId }) => {
  const id = shopId || actor.shopId || null;
  if (!isFeatureEnabledFor({ role: actor.role, shopId: id }, "offers")) return { offers: [] }; // is shop ko offers module nahi diya
  const today = todayInIndia();
  const rows = await Offer.findAll({ where: { ...STATE_WHERE("active", today), [Op.or]: id ? [{ shopId: null }, { shopId: id }] : [{ shopId: null }] }, include, order: [["endsAt", "ASC"]], limit: 50 });
  return { offers: rows.map(serialize) };
};

const findOwn = async (actor, id) => {
  if (!canManage(actor)) throw new AppError("You do not have permission to do this", 403, { code: "PERMISSION_DENIED" });
  const o = await Offer.findOne({ where: { id, ...(isPlatform(actor) ? {} : { shopId: actor.shopId }) }, include });
  if (!o) throw notFound();
  return o;
};

const save = async (fn) => {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof UniqueConstraintError) {
      const e = new AppError("This offer code is already used", 409, { code: "OFFER_CODE_TAKEN" });
      e.details = { code: "OFFER_CODE_TAKEN" };
      throw e;
    }
    throw err;
  }
};

export const createOffer = async (actor, { shopId, ...data }) => {
  if (!canManage(actor)) throw new AppError("You do not have permission to do this", 403, { code: "PERMISSION_DENIED" });
  let target = null;
  if (isPlatform(actor)) {
    if (shopId && !(await Shop.findByPk(shopId, { attributes: ["id"] }))) throw new AppError("Shop not found", 404, { code: "SHOP_NOT_FOUND" });
    target = shopId || null; // khaali = sab shops
  } else target = actor.shopId;
  const o = await save(() => Offer.create({ ...data, shopId: target, createdBy: actor.id }));
  return serialize(await Offer.findByPk(o.id, { include }));
};

export const updateOffer = async (actor, id, changes) => {
  const o = await findOwn(actor, id);
  const next = { ...o.get({ plain: true }), ...changes };
  if (next.startsAt > next.endsAt) {
    const e = new AppError("End date must be after start date", 400, { code: "OFFER_DATES_INVALID" });
    e.details = { endsAt: "OFFER_DATES_INVALID" };
    throw e;
  }
  if (next.discountType === "PERCENT" && Number(next.discountValue) > 90) {
    const e = new AppError("Percent discount is too high", 400, { code: "DISCOUNT_TOO_HIGH" });
    e.details = { discountValue: "DISCOUNT_TOO_HIGH" };
    throw e;
  }
  await save(() => o.update({ ...changes, updatedBy: actor.id }));
  return serialize(await Offer.findByPk(id, { include }));
};

export const deleteOffer = async (actor, id) => {
  const o = await findOwn(actor, id);
  await o.destroy();
  return { deleted: true };
};

/** Panel ke liye ginti */
export const offerCounts = async () => {
  const today = todayInIndia();
  const [active, scheduled] = await Promise.all([Offer.count({ where: STATE_WHERE("active", today) }), Offer.count({ where: STATE_WHERE("scheduled", today) })]);
  return { active, scheduled };
};
