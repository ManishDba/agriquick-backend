import AppError from "../../../core/AppError.js";

// Data-level access rules. Doosre modules (products, orders, deliveries)
// in helpers se check karein ki user ye record dekh/badal sakta hai ya nahi.
// Role keys hardcode nahi: sirf role.scope dekha jata hai, isliye naye roles
// bina code badle kaam karte hain.

/** Platform scope (SUPER_ADMIN jaisa): saari shops */
export const isPlatform = (user) => user?.role?.scope === "platform";

/** Platform-level kaam (roles badalna, shop banana...) sirf platform scope */
export const assertPlatform = (user) => {
  if (!isPlatform(user)) {
    throw new AppError("Only platform admins can do this", 403, { code: "PLATFORM_ONLY" });
  }
};

/**
 * Shop staff (shop scope) ki shop band ho to login/API nahi.
 * ctx = loadUserContext() wala object. Customer (self) aur platform par lagu nahi.
 */
export const assertShopActive = (ctx) => {
  if (ctx.role.scope === "shop" && ctx.shop && ctx.shop.status !== "active") {
    throw new AppError("Your shop is not active", 403, { code: "SHOP_INACTIVE" });
  }
};

// ---------- Global + shop records (categories, brands...) ----------
// shopId null = global (platform banata hai, sab shops dekhti hain); warna sirf us shop ka.
//   platform -> sab dekhe/badle;  shop -> global + apni dekhe, sirf apni badle

/** Ye global/shop record user dekh sakta hai? */
export const canSeeShared = (user, record) =>
  isPlatform(user) || record.shopId === null || Number(record.shopId) === Number(user.shopId);

/** Badal sakta hai? (global sirf platform) */
export const canEditShared = (user, record) =>
  isPlatform(user) || (record.shopId !== null && Number(record.shopId) === Number(user.shopId));

/** Sequelize where: user ko dikhne wale global/shop records */
export const sharedVisibleWhere = (user, Op) =>
  isPlatform(user) ? {} : { [Op.or]: [{ shopId: null }, { shopId: user.shopId }] };

/** Kya user is shop ka private data dekh sakta hai? */
export const canAccessShop = (user, shopId) => {
  if (!user || shopId === null || shopId === undefined) return false;
  if (user.role.scope === "platform") return true;
  if (user.role.scope === "shop") return Number(user.shopId) === Number(shopId);
  return false; // self scope: shop ka private data nahi
};

export const assertShopAccess = (user, shopId) => {
  if (!canAccessShop(user, shopId)) {
    throw new AppError("You do not have access to this shop", 403, { code: "SHOP_ACCESS_DENIED" });
  }
};

/**
 * Kisi record tak pahunch:
 *  platform -> sab
 *  shop     -> record usi shop ka ho
 *  self     -> record user ka apna ho (ownerId === user.id)
 * Delivery partner ke "assigned" deliveries ke liye ownerId = assigned partner id do.
 */
export const canAccessRecord = (user, { shopId, ownerId } = {}) => {
  if (!user) return false;
  if (user.role.scope === "platform") return true;
  if (ownerId !== undefined && ownerId !== null && Number(ownerId) === Number(user.id)) return true;
  if (user.role.scope === "shop") return shopId !== undefined && Number(shopId) === Number(user.shopId);
  return false;
};

export const assertRecordAccess = (user, record) => {
  if (!canAccessRecord(user, record)) {
    throw new AppError("You do not have access to this record", 403, { code: "RECORD_ACCESS_DENIED" });
  }
};

/**
 * Sequelize query ke liye "where" filter jo user ke scope tak seemit kare.
 *   Order.findAll({ where: { ...scopeWhere(req.user, { ownerField: "customerId" }) } })
 */
export const scopeWhere = (user, { shopField = "shopId", ownerField = "userId" } = {}) => {
  if (user.role.scope === "platform") return {};
  if (user.role.scope === "shop") return { [shopField]: user.shopId };
  return { [ownerField]: user.id };
};
