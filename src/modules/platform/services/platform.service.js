import { Op } from "sequelize";
import sequelize from "../../../config/db.js";
import AppError from "../../../core/AppError.js";
import { isFeatureEnabled, isFeatureEnvEnabled, setFeatureOverrides, shopHasModule, SHOP_MODULES } from "../../../config/features.js";
import { User, Role } from "../../authentication/models/index.js";
import { Shop, loadShopFeatures } from "../../shops/index.js";
import { AppSetting } from "../../theme/index.js";
import { sendNotification, NotificationDelivery } from "../../notifications/index.js";
import { AuditLog } from "../../audit/index.js";
import { complaintCounts } from "../../complaints/index.js";
import { offerCounts } from "../../offers/index.js";
import Announcement from "../models/announcement.model.js";
import { CORE_MODULES, PLANS, GENERAL_DEFAULTS } from "../config/platform.options.js";

// Super Admin panel ka apna kaam (baaki sab maujooda modules ke APIs se): platform settings, modules ka
// runtime switch, shop ka plan (future-ready), ghoshna (announcement), panel ka overview (ginti).

const KEY = { general: "platform.general", modules: "platform.modules" };
const readSetting = async (key) => (await AppSetting.findByPk(key))?.value || {};
const writeSetting = (key, value, actorId) => AppSetting.upsert({ key, value, updatedBy: actorId });

// ---------- general ----------
export const getGeneral = async () => ({ ...GENERAL_DEFAULTS, ...(await readSetting(KEY.general)) });
export const saveGeneral = async (actor, changes) => {
  const next = { ...(await getGeneral()), ...changes };
  await writeSetting(KEY.general, next, actor.id);
  return next;
};

// ---------- modules (runtime switch) ----------
/** Server start par + har minute: DB se switch padho (kai server hon to bhi sab ek jaise) */
export const loadModuleOverrides = async () => {
  setFeatureOverrides(await readSetting(KEY.modules));
  await loadShopFeatures();
};

const allModules = async () => (await import("../../index.js")).default;

export const listModules = async () => {
  const overrides = await readSetting(KEY.modules);
  return (await allModules()).map((m) => ({
    name: m.name,
    core: Boolean(m.alwaysEnabled || CORE_MODULES.includes(m.name)),
    envEnabled: Boolean(m.alwaysEnabled || isFeatureEnvEnabled(m.name)), // .env mein band = server par route hi nahi
    enabled: Boolean(m.alwaysEnabled || isFeatureEnabled(m.name)),
    switchedOff: overrides[m.name] === false,
  }));
};

export const setModule = async (actor, name, enabled) => {
  const mod = (await allModules()).find((m) => m.name === name);
  if (!mod) throw new AppError("Module not found", 404, { code: "MODULE_NOT_FOUND" });
  if (mod.alwaysEnabled || CORE_MODULES.includes(name)) throw new AppError("This module cannot be turned off", 409, { code: "MODULE_CORE" });
  if (enabled && !isFeatureEnvEnabled(name)) throw new AppError("This module is turned off on the server (.env)", 409, { code: "MODULE_ENV_DISABLED" });
  const overrides = await readSetting(KEY.modules);
  if (enabled) delete overrides[name];
  else overrides[name] = false;
  await writeSetting(KEY.modules, overrides, actor.id);
  setFeatureOverrides(overrides);
  return listModules();
};

// ---------- shop ke modules (kis shop ko kya diya) ----------
const shopModules = (shop) => {
  const off = new Set(shop.modulesOff);
  return {
    shop: { id: shop.id, name: shop.name },
    modules: Object.entries(SHOP_MODULES).map(([name, requires]) => ({
      name,
      on: !off.has(name), // switch
      platformOn: isFeatureEnabled(name), // sab shops ke liye band ho to yahan se chalu nahi hota
      enabled: isFeatureEnabled(name) && shopHasModule(name, shop.id, off), // asal mein milta hai
      needs: requires.filter((m) => !shopHasModule(m, shop.id, off)), // inke band hone se ruka hai
    })),
  };
};
const findShop = async (id, options) => {
  const shop = await Shop.findByPk(id, options);
  if (!shop) throw new AppError("Shop not found", 404, { code: "SHOP_NOT_FOUND" });
  return shop;
};

export const getShopModules = async (shopId) => shopModules(await findShop(shopId));

/** Ek module do / wapas lo. Data nahi mitta. Dene par uske zaroori module bhi chalu. */
export const setShopModule = async (shopId, name, enabled) => {
  if (!Object.hasOwn(SHOP_MODULES, name)) {
    const exists = (await allModules()).some((m) => m.name === name);
    throw exists ? new AppError("This module cannot be turned off", 409, { code: "MODULE_CORE" }) : new AppError("Module not found", 404, { code: "MODULE_NOT_FOUND" });
  }
  // Shop row par lock: ek saath do toggle -> koi badlaav kho na jaye
  const shop = await sequelize.transaction(async (transaction) => {
    const row = await findShop(shopId, { transaction, lock: transaction.LOCK.UPDATE });
    const off = new Set(row.modulesOff);
    const turnOn = (m) => {
      off.delete(m);
      SHOP_MODULES[m].forEach(turnOn);
    };
    if (enabled) turnOn(name);
    else off.add(name);
    return row.update({ modulesOff: [...off].sort() }, { transaction });
  });
  await loadModuleOverrides(); // is server par turant; baaki servers par ek minute mein
  return shopModules(shop);
};

// ---------- plans (subscription, future-ready) ----------
export const listPlans = async () => {
  const rows = await Shop.findAll({ attributes: ["plan", [sequelize.fn("COUNT", sequelize.col("id")), "n"]], group: ["plan"], raw: true });
  const counts = Object.fromEntries(rows.map((r) => [r.plan, Number(r.n)]));
  return { plans: PLANS.map((p) => ({ ...p, shops: counts[p.key] || 0 })) };
};

export const setShopPlan = async (actor, shopId, { plan, planStatus, planExpiresAt }) => {
  const shop = await Shop.findByPk(shopId);
  if (!shop) throw new AppError("Shop not found", 404, { code: "SHOP_NOT_FOUND" });
  await shop.update({ ...(plan ? { plan } : {}), ...(planStatus ? { planStatus } : {}), ...(planExpiresAt !== undefined ? { planExpiresAt } : {}) });
  return { id: shop.id, name: shop.name, plan: shop.plan, planStatus: shop.planStatus, planExpiresAt: shop.planExpiresAt };
};

// ---------- announcements ----------
const serializeAnnouncement = (a) => ({ id: a.id, title: a.title, message: a.message, roles: a.roles, shopId: a.shopId, channels: a.channels, recipients: a.recipients, createdBy: a.creator ? { id: a.creator.id, name: a.creator.name } : null, createdAt: a.createdAt });

/** Chune roles (+ shop) ke active users ko notifications se (har user ki apni pasand / bhasha laagu) */
export const sendAnnouncement = async (actor, { title, message, roles, shopId, channels }) => {
  if (shopId && !(await Shop.findByPk(shopId, { attributes: ["id"] }))) throw new AppError("Shop not found", 404, { code: "SHOP_NOT_FOUND" });
  const users = await User.findAll({
    where: { status: "active", ...(shopId ? { shopId } : {}) },
    attributes: ["id", "shopId"],
    include: [{ model: Role, as: "role", attributes: [], where: { key: { [Op.in]: roles } } }],
  });
  const a = await Announcement.create({ title, message, roles, shopId: shopId || null, channels, recipients: users.length, createdBy: actor.id });
  for (const u of users) {
    await sendNotification({ event: "platform.announcement", userId: u.id, shopId: u.shopId, data: { title, message, announcementId: a.id }, channels, dedupeKey: `announcement:${a.id}:${u.id}` });
  }
  return serializeAnnouncement(await Announcement.findByPk(a.id, { include: ["creator"] }));
};

export const listAnnouncements = async ({ page = 1, limit = 20 }) => {
  const { rows, count } = await Announcement.findAndCountAll({ include: ["creator"], order: [["createdAt", "DESC"], ["id", "DESC"]], limit, offset: (page - 1) * limit });
  return { announcements: rows.map(serializeAnnouncement), pagination: { page, limit, total: count, pages: Math.max(1, Math.ceil(count / limit)) } };
};

// ---------- panel overview (sirf ginti; aankde reports / dashboard se) ----------
const countBy = async (Model, col, opts = {}) => {
  const rows = await Model.findAll({ attributes: [col, [sequelize.fn("COUNT", sequelize.col(`${Model.name}.id`)), "n"]], group: [col], raw: true, ...opts });
  return Object.fromEntries(rows.map((r) => [r[col], Number(r.n)]));
};

export const overview = async () => {
  const dayAgo = new Date(Date.now() - 86_400_000);
  const [shops, users, complaints, offers, failedMessages, activity24h, modules] = await Promise.all([
    countBy(Shop, "status"),
    User.findAll({ attributes: [[sequelize.col("role.key"), "role"], [sequelize.fn("COUNT", sequelize.col("User.id")), "n"]], include: [{ model: Role, as: "role", attributes: [] }], group: ["role.key"], raw: true }),
    isFeatureEnabled("complaints") ? complaintCounts() : null,
    isFeatureEnabled("offers") ? offerCounts() : null,
    NotificationDelivery.count({ where: { status: "FAILED" } }),
    isFeatureEnabled("audit") ? AuditLog.count({ where: { createdAt: { [Op.gte]: dayAgo } } }) : null,
    listModules(),
  ]);
  return {
    shops: { active: shops.active || 0, inactive: shops.inactive || 0, suspended: shops.suspended || 0, total: Object.values(shops).reduce((s, n) => s + n, 0) },
    users: Object.fromEntries(users.map((r) => [r.role, Number(r.n)])),
    complaints,
    offers,
    failedMessages,
    activity24h,
    modules: { total: modules.length, off: modules.filter((m) => !m.enabled).length },
  };
};
