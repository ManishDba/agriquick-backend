import { Op } from "sequelize";
import sequelize from "../../../config/db.js";
import Shop from "../models/shop.model.js";
import { User, Role, Permission, isPlatform, assertPlatform, canAccessShop } from "../../authentication/index.js";
import { saveImage, removeFile } from "../../../core/storage.js";
import { uniqueSlug } from "../../../core/slug.js";
import AppError from "../../../core/AppError.js";
import { CUSTOMER_FEATURES, isFeatureEnabled, setShopFeatures } from "../../../config/features.js";

// Shops:
//   platform (SUPER_ADMIN) -> saari shops: banana, badalna, chalu/band
//   shop (SHOP_ADMIN)      -> sirf apni shop: dekhna, badalna (status/slug nahi)
// Doosri shop "nahi mili" (404) dikhti hai, taaki pata bhi na chale ki wo hai.

// Shop ke staff ko "admin" maana jata hai jiske role mein ye permission ho (role key hardcode nahi)
const ADMIN_PERMISSION = "shop.update";

const notFound = () => new AppError("Shop not found", 404, { code: "SHOP_NOT_FOUND" });

const serializeShop = (s, extra = {}) => ({
  id: s.id,
  name: s.name,
  slug: s.slug,
  status: s.status,
  statusReason: s.statusReason,
  statusChangedAt: s.statusChangedAt,
  plan: s.plan,
  planStatus: s.planStatus,
  planExpiresAt: s.planExpiresAt,
  ownerName: s.ownerName,
  email: s.email,
  phone: s.phone,
  address: s.address,
  city: s.city,
  state: s.state,
  pincode: s.pincode,
  gstNumber: s.gstNumber,
  logoUrl: s.logoUrl,
  createdAt: s.createdAt,
  updatedAt: s.updatedAt,
  ...extra,
});

// List ke liye ginti (ek query mein, har shop par alag query nahi)
const countAttributes = [
  [
    sequelize.literal(
      `(SELECT COUNT(*) FROM users u JOIN roles r ON r.id = u.role_id WHERE u.shop_id = "Shop"."id" AND r.scope = 'shop')`
    ),
    "teamCount",
  ],
  [
    sequelize.literal(
      `(SELECT COUNT(*) FROM users u JOIN roles r ON r.id = u.role_id WHERE u.shop_id = "Shop"."id" AND r.scope = 'self')`
    ),
    "customerCount",
  ],
];

/** Shop ka URL naam (pehle se ho to -2, -3...) */
const shopSlug = (name) =>
  uniqueSlug(name, async (slug) => Boolean(await Shop.findOne({ where: { slug }, attributes: ["id"] })), "shop");

const assertUnique = async ({ slug, gstNumber }, exceptId) => {
  const notSelf = exceptId ? { id: { [Op.ne]: exceptId } } : {};
  if (slug && (await Shop.findOne({ where: { slug, ...notSelf }, attributes: ["id"] }))) {
    throw new AppError("This shop URL name is already used", 409, { code: "SLUG_TAKEN" });
  }
  if (gstNumber && (await Shop.findOne({ where: { gstNumber, ...notSelf }, attributes: ["id"] }))) {
    throw new AppError("Another shop already has this GST number", 409, { code: "GST_TAKEN" });
  }
};

/**
 * Shop ka kaam (stock, purchases...) kis shop ke liye:
 *   shop admin -> hamesha apni shop (bheji gayi shopId nazarandaz)
 *   platform   -> shopId zaroori aur shop maujood ho
 */
export const resolveActorShop = async (actor, shopId) => {
  if (!isPlatform(actor)) return Number(actor.shopId);
  if (!shopId) throw new AppError("Please choose a shop", 400, { code: "SHOP_REQUIRED" });
  if (!(await Shop.findByPk(shopId, { attributes: ["id"] }))) throw new AppError("Shop not found", 404, { code: "SHOP_NOT_FOUND" });
  return Number(shopId);
};

/** Actor ke scope mein ho to shop, warna 404 */
const findAccessibleShop = async (actor, id) => {
  if (!canAccessShop(actor, id)) throw notFound();
  const shop = await Shop.findByPk(id);
  if (!shop) throw notFound();
  return shop;
};

export const listShops = async (actor, { search, status, page = 1, limit = 20 } = {}) => {
  const where = {};
  if (!isPlatform(actor)) {
    if (!actor.shopId) throw notFound();
    where.id = actor.shopId; // apni shop hi
  }
  if (status) where.status = status;
  if (search) {
    const like = { [Op.iLike]: `%${search.replace(/[%_\\]/g, "\\$&")}%` };
    where[Op.or] = [{ name: like }, { ownerName: like }, { city: like }, { phone: like }, { gstNumber: like }, { slug: like }];
  }

  const { rows, count } = await Shop.findAndCountAll({
    where,
    attributes: { include: countAttributes },
    order: [["createdAt", "DESC"], ["id", "DESC"]],
    limit,
    offset: (page - 1) * limit,
  });

  return {
    shops: rows.map((s) =>
      serializeShop(s, { teamCount: Number(s.get("teamCount")), customerCount: Number(s.get("customerCount")) })
    ),
    pagination: { page, limit, total: count, pages: Math.max(1, Math.ceil(count / limit)) },
  };
};

/** Shop + uski team (shop scope wale users) + customers ki ginti */
export const getShop = async (actor, id) => {
  const shop = await findAccessibleShop(actor, id);

  const team = await User.findAll({
    where: { shopId: shop.id },
    include: [
      {
        model: Role,
        as: "role",
        where: { scope: "shop" },
        include: [{ model: Permission, as: "permissions", attributes: ["key"], through: { attributes: [] } }],
      },
    ],
    order: [["name", "ASC"], ["id", "ASC"]],
  });
  const customerCount = await User.count({
    where: { shopId: shop.id },
    include: [{ model: Role, as: "role", where: { scope: "self" } }],
  });

  const members = team.map((u) => ({
    id: u.id,
    name: u.name,
    email: u.email,
    phone: u.phone,
    status: u.status,
    role: { key: u.role.key, name: u.role.name },
    isAdmin: u.role.permissions.some((p) => p.key === ADMIN_PERMISSION),
  }));

  return serializeShop(shop, {
    team: members,
    teamCount: members.length,
    adminCount: members.filter((m) => m.isAdmin && m.status === "active").length,
    customerCount,
  });
};

export const createShop = async (actor, data) => {
  assertPlatform(actor);
  const slug = data.slug || (await shopSlug(data.name));
  await assertUnique({ slug, gstNumber: data.gstNumber });
  const shop = await Shop.create({ ...data, slug, status: "active" });
  return getShop(actor, shop.id);
};

export const updateShop = async (actor, id, changes) => {
  const shop = await findAccessibleShop(actor, id);
  if (changes.slug !== undefined && !isPlatform(actor)) assertPlatform(actor); // slug sirf platform
  await assertUnique({ slug: changes.slug, gstNumber: changes.gstNumber }, shop.id);
  await shop.update(changes);
  return getShop(actor, shop.id);
};

/** Chalu/band: sirf platform. Band shop ka staff turant ruk jata hai (authenticate har request par jaanchta hai). */
/** Chalu / band / suspend (wajah ke saath). Shop ke admins ko suchna (notifications module, agar load ho) */
export const setShopStatus = async (actor, id, { status, reason = null }) => {
  assertPlatform(actor);
  const shop = await findAccessibleShop(actor, id);
  if (shop.status === status && (shop.statusReason || null) === reason) return getShop(actor, shop.id);
  await shop.update({ status, statusReason: status === "active" ? null : reason, statusChangedAt: new Date(), statusChangedBy: actor.id });
  for (const listener of statusListeners) await listener({ shop, status, reason, actor });
  return getShop(actor, shop.id);
};

// ---------- shop ke switch (modules + grahak ka app) ----------
/** DB -> memory (config/features.js). Badalne par turant, aur platform module har minute (kai servers ek jaise) */
export const loadShopFeatures = async () => setShopFeatures(await Shop.findAll({ attributes: ["id", "modulesOff", "customerHidden"], raw: true }));

const customerApp = (shop) => ({
  shop: { id: shop.id, name: shop.name },
  items: Object.entries(CUSTOMER_FEATURES).map(([key, module]) => ({ key, visible: !shop.customerHidden.includes(key), available: isFeatureEnabled(module, shop.id) })),
});

/** Grahak ko app mein kya dikhta hai. available false = wo module hi is shop ko nahi mila */
export const getCustomerApp = async (actor, id) => customerApp(await findAccessibleShop(actor, id));

export const setCustomerFeature = async (actor, id, key, visible) => {
  if (!Object.hasOwn(CUSTOMER_FEATURES, key)) throw new AppError("Setting not found", 404, { code: "SETTING_NOT_FOUND" });
  await findAccessibleShop(actor, id);
  // Row par lock: ek saath do toggle -> dono bachein
  const shop = await sequelize.transaction(async (transaction) => {
    const row = await Shop.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
    const hidden = new Set(row.customerHidden);
    if (visible) hidden.delete(key);
    else hidden.add(key);
    return row.update({ customerHidden: [...hidden].sort() }, { transaction });
  });
  await loadShopFeatures();
  return customerApp(shop);
};

// Doosre modules (notifications): onShopStatusChange(async ({ shop, status, reason, actor }) => {})
const statusListeners = [];
export const onShopStatusChange = (listener) => {
  statusListeners.push(listener);
};

/** Naya logo: pehle naya save, phir purana hatao (beech mein fail ho to purana bacha rahe) */
export const uploadLogo = async (actor, id, image) => {
  const shop = await findAccessibleShop(actor, id);
  const { url, key } = await saveImage(image, "shops/logos");
  const oldKey = shop.logoKey;
  await shop.update({ logoUrl: url, logoKey: key });
  await removeFile(oldKey);
  return getShop(actor, shop.id);
};

export const removeLogo = async (actor, id) => {
  const shop = await findAccessibleShop(actor, id);
  const oldKey = shop.logoKey;
  await shop.update({ logoUrl: null, logoKey: null });
  await removeFile(oldKey);
  return getShop(actor, shop.id);
};
