import { QueryTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import { StockItem, StockMovement, InventorySetting } from "../models/index.js";
import { resolveActorShop } from "../../shops/index.js";
import { ProductVariant, Product } from "../../products/index.js";
import { descendantIds } from "../../categories/index.js";
import AppError from "../../../core/AppError.js";

// Stock hamesha kisi shop ka (shop + pack size / variant):
//   platform (SUPER_ADMIN) -> shop chunni zaroori (?shopId= / body.shopId)
//   shop (SHOP_ADMIN)      -> hamesha apni shop
// Shop ke paas: global catalog ke pack + apne products ke pack.

const qty = (v) => Math.round(Number(v || 0) * 1000) / 1000;

/** Kis shop ka stock: shop admin apni; platform ko batani padegi (shops module ka niyam) */
const resolveShop = resolveActorShop;

/** Variant is shop ka (global catalog ya shop ka apna product) ho tabhi */
const findVariantForShop = async (variantId, shopId, transaction) => {
  const variant = await ProductVariant.findByPk(variantId, {
    include: [{ model: Product, as: "product", attributes: ["id", "shopId", "name", "unit"] }],
    transaction,
  });
  if (!variant || (variant.product.shopId !== null && variant.product.shopId !== shopId)) {
    throw new AppError("Product pack not found", 404, { code: "VARIANT_NOT_FOUND" });
  }
  return variant;
};

const loadSettings = async (shopId, transaction) => {
  const row = await InventorySetting.findByPk(shopId, { transaction });
  return { allowNegativeStock: row?.allowNegativeStock ?? false, defaultMinStock: qty(row?.defaultMinStock) };
};

/** Shop + variant ki stock row (na ho to banao), transaction ke andar LOCK ke saath */
const lockItem = async (shopId, variant, transaction) => {
  await StockItem.findOrCreate({
    where: { shopId, variantId: variant.id },
    defaults: { shopId, variantId: variant.id, productId: variant.productId },
    transaction,
  });
  return StockItem.findOne({ where: { shopId, variantId: variant.id }, lock: transaction.LOCK.UPDATE, transaction });
};

/** Apni transaction ho to usi mein, warna nayi */
const inTransaction = (transaction, fn) => (transaction ? fn(transaction) : sequelize.transaction(fn));

// ---------- Aage ke modules ke liye (purchases, orders) + is module ke APIs ----------
/**
 * Stock badlo aur itihaas mein darj karo.
 *   type: "add" | "remove" | "set" (gina hua number)
 *   await applyStockMovement({ shopId, variantId, type: "remove", reason: "sale", quantity: 2,
 *                              referenceType: "order", referenceId: 55, userId }, { transaction })
 * Minus stock: shop setting allowNegativeStock na ho to STOCK_INSUFFICIENT (available se zyada nahi ghata sakte).
 */
export const applyStockMovement = (entry, { transaction } = {}) =>
  inTransaction(transaction, async (t) => {
    const { shopId, variantId, type, reason, quantity, note, movementDate, referenceType, referenceId, userId } = entry;
    const variant = await findVariantForShop(variantId, shopId, t);
    const settings = await loadSettings(shopId, t);
    const item = await lockItem(shopId, variant, t);

    const before = qty(item.quantity);
    const reserved = qty(item.reserved);
    const change = type === "add" ? qty(quantity) : type === "remove" ? -qty(quantity) : qty(qty(quantity) - before);
    const after = qty(before + change);

    if (!settings.allowNegativeStock) {
      if (type === "remove" && after - reserved < 0) {
        throw new AppError("Not enough stock", 409, { code: "STOCK_INSUFFICIENT", params: { available: qty(before - reserved) } });
      }
      if (type === "set" && after < reserved) {
        throw new AppError("Stock cannot be below reserved quantity", 409, { code: "STOCK_BELOW_RESERVED", params: { reserved } });
      }
    }

    await item.update({ quantity: after, lastMovementAt: new Date() }, { transaction: t });
    const movement = await StockMovement.create(
      {
        stockItemId: item.id,
        shopId,
        productId: variant.productId,
        variantId: variant.id,
        type,
        reason,
        quantityChange: change,
        quantityBefore: before,
        quantityAfter: after,
        movementDate: movementDate || new Date().toISOString().slice(0, 10),
        note,
        referenceType,
        referenceId,
        createdBy: userId,
      },
      { transaction: t }
    );
    return { item, movement };
  });

/** Orders module: order ke liye maal rakh do (available ghatta hai, haath ka stock nahi) */
export const reserveStock = ({ shopId, variantId, quantity }, { transaction } = {}) =>
  inTransaction(transaction, async (t) => {
    const variant = await findVariantForShop(variantId, shopId, t);
    const settings = await loadSettings(shopId, t);
    const item = await lockItem(shopId, variant, t);
    const available = qty(item.quantity) - qty(item.reserved);
    if (!settings.allowNegativeStock && available < qty(quantity)) {
      throw new AppError("Not enough stock", 409, { code: "STOCK_INSUFFICIENT", params: { available } });
    }
    await item.update({ reserved: qty(qty(item.reserved) + qty(quantity)) }, { transaction: t });
    return item;
  });

/** Orders module: rakha hua maal chhodo (order cancel / deliver hone par) */
export const releaseStock = ({ shopId, variantId, quantity }, { transaction } = {}) =>
  inTransaction(transaction, async (t) => {
    const variant = await findVariantForShop(variantId, shopId, t);
    const item = await lockItem(shopId, variant, t);
    await item.update({ reserved: Math.max(0, qty(qty(item.reserved) - qty(quantity))) }, { transaction: t });
    return item;
  });

// ---------- list / details (ek SQL: shop ke saare pack, stock na ho to 0) ----------
const baseSql = `
  FROM product_variants v
  JOIN products p ON p.id = v.product_id
  LEFT JOIN stock_items s ON s.variant_id = v.id AND s.shop_id = :shopId
  LEFT JOIN inventory_settings st ON st.shop_id = :shopId
  WHERE (p.shop_id IS NULL OR p.shop_id = :shopId)`;

// List / ginti mein global pack tabhi jab shop ne joda ho (apna daam rakha ya stock hai) - poora catalog har shop mein nahi
const CARRIED_SQL = ` AND (p.shop_id = :shopId OR s.id IS NOT NULL OR EXISTS (SELECT 1 FROM variant_shop_prices sp WHERE sp.variant_id = v.id AND sp.shop_id = :shopId))`;

const AVAILABLE = "(COALESCE(s.quantity, 0) - COALESCE(s.reserved, 0))";
const MIN_LEVEL = "COALESCE(s.min_stock, st.default_min_stock, 0)";

const selectSql = `
  SELECT v.id AS "variantId", v.name AS "variantName", v.pack_size AS "packSize", v.sku, v.barcode, v.status AS "variantStatus",
         p.id AS "productId", p.name AS "productName", p.unit, p.status AS "productStatus", p.shop_id AS "productShopId",
         (SELECT i.url FROM product_images i WHERE i.product_id = p.id ORDER BY i.sort_order, i.id LIMIT 1) AS "imageUrl",
         COALESCE(s.quantity, 0) AS quantity, COALESCE(s.reserved, 0) AS reserved, ${AVAILABLE} AS available,
         s.min_stock AS "ownMinStock", ${MIN_LEVEL} AS "minLevel", s.last_movement_at AS "lastMovementAt"`;

const serializeRow = (r) => {
  const available = qty(r.available);
  const minLevel = qty(r.minLevel);
  return {
    variantId: r.variantId,
    product: { id: r.productId, name: r.productName, unit: r.unit, status: r.productStatus, isGlobal: r.productShopId === null, imageUrl: r.imageUrl },
    variant: { id: r.variantId, name: r.variantName || `${Number(r.packSize)} ${r.unit}`, sku: r.sku, barcode: r.barcode, status: r.variantStatus },
    quantity: qty(r.quantity),
    reserved: qty(r.reserved),
    available,
    minStock: r.ownMinStock === null ? null : qty(r.ownMinStock), // is pack ka apna level
    minLevel, // lagne wala level (apna ya shop default)
    stockStatus: available <= 0 ? "out" : minLevel > 0 && available <= minLevel ? "low" : "in_stock",
    lastMovementAt: r.lastMovementAt,
  };
};

const STATUS_SQL = {
  out: `${AVAILABLE} <= 0`,
  low: `${AVAILABLE} > 0 AND ${MIN_LEVEL} > 0 AND ${AVAILABLE} <= ${MIN_LEVEL}`,
  in_stock: `${AVAILABLE} > 0`,
};
const SORT_SQL = {
  name_asc: `p.name ASC, v.sort_order ASC, v.id ASC`,
  available_asc: `${AVAILABLE} ASC, p.name ASC, v.id ASC`,
  available_desc: `${AVAILABLE} DESC, p.name ASC, v.id ASC`,
};

export const listStock = async (actor, { shopId, search, categoryId, brandId, stockStatus, sort, page = 1, limit = 20 }) => {
  const shop = await resolveShop(actor, shopId);
  const replacements = { shopId: shop, limit, offset: (page - 1) * limit };
  let where = "";
  if (search) {
    where += ` AND (p.name ILIKE :search OR v.sku ILIKE :search OR v.barcode ILIKE :search)`;
    replacements.search = `%${search.replace(/[%_\\]/g, "\\$&")}%`;
  }
  if (categoryId) {
    where += ` AND p.category_id IN (:categoryIds)`;
    replacements.categoryIds = (await descendantIds(categoryId)).concat(-1); // subcategories samet
  }
  if (brandId) {
    where += ` AND p.brand_id = :brandId`;
    replacements.brandId = brandId;
  }
  if (stockStatus) where += ` AND ${STATUS_SQL[stockStatus]}`;

  const [rows, [{ count }]] = await Promise.all([
    sequelize.query(`${selectSql} ${baseSql}${CARRIED_SQL} ${where} ORDER BY ${SORT_SQL[sort]} LIMIT :limit OFFSET :offset`, { replacements, type: QueryTypes.SELECT }),
    sequelize.query(`SELECT COUNT(*)::int AS count ${baseSql}${CARRIED_SQL} ${where}`, { replacements, type: QueryTypes.SELECT }),
  ]);
  return {
    shopId: shop,
    items: rows.map(serializeRow),
    pagination: { page, limit, total: count, pages: Math.max(1, Math.ceil(count / limit)) },
  };
};

/** Minimum stock alerts: kitne pack khatam / kam */
export const getSummary = async (actor, { shopId }) => {
  const shop = await resolveShop(actor, shopId);
  const [row] = await sequelize.query(
    `SELECT COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE ${STATUS_SQL.out})::int AS "outOfStock",
            COUNT(*) FILTER (WHERE ${STATUS_SQL.low})::int AS "lowStock",
            COUNT(*) FILTER (WHERE COALESCE(s.reserved, 0) > 0)::int AS "withReserved"
     ${baseSql}${CARRIED_SQL} AND p.status = 'active' AND v.status = 'active'`,
    { replacements: { shopId: shop }, type: QueryTypes.SELECT }
  );
  return { shopId: shop, ...row, settings: await loadSettings(shop) };
};

export const getStockItem = async (actor, variantId, { shopId }) => {
  const shop = await resolveShop(actor, shopId);
  await findVariantForShop(variantId, shop);
  const [row] = await sequelize.query(`${selectSql} ${baseSql} AND v.id = :variantId`, {
    replacements: { shopId: shop, variantId },
    type: QueryTypes.SELECT,
  });
  return serializeRow(row);
};

/** API: stock jodo / ghatao / ginti (user ke naam se darj) */
export const recordMovement = async (actor, variantId, data) => {
  const shopId = await resolveShop(actor, data.shopId);
  await applyStockMovement({ ...data, shopId, variantId, userId: actor.id });
  return getStockItem(actor, variantId, { shopId });
};

/** Ek pack ka minimum level (null = shop ki default) */
export const setMinStock = async (actor, variantId, { minStock, shopId }) => {
  const shop = await resolveShop(actor, shopId);
  const variant = await findVariantForShop(variantId, shop);
  await sequelize.transaction(async (t) => {
    const item = await lockItem(shop, variant, t);
    await item.update({ minStock }, { transaction: t });
  });
  return getStockItem(actor, variantId, { shopId: shop });
};

export const getSettings = async (actor, { shopId }) => {
  const shop = await resolveShop(actor, shopId);
  return { shopId: shop, ...(await loadSettings(shop)) };
};

export const updateSettings = async (actor, { shopId, ...changes }) => {
  const shop = await resolveShop(actor, shopId);
  const [row] = await InventorySetting.findOrCreate({ where: { shopId: shop }, defaults: { shopId: shop } });
  await row.update(changes);
  return { shopId: shop, ...(await loadSettings(shop)) };
};

/** Stock ka itihaas: kab, kya, kitna, pehle/baad, kyun, kisne */
export const listMovements = async (actor, { shopId, variantId, type, reason, from, to, search, page = 1, limit = 20 }) => {
  const shop = await resolveShop(actor, shopId);
  const replacements = { shopId: shop, limit, offset: (page - 1) * limit };
  let where = "WHERE m.shop_id = :shopId";
  if (variantId) {
    where += " AND m.variant_id = :variantId";
    replacements.variantId = variantId;
  }
  if (type) {
    where += " AND m.type = :type";
    replacements.type = type;
  }
  if (reason) {
    where += " AND m.reason = :reason";
    replacements.reason = reason;
  }
  if (from) {
    where += " AND m.movement_date >= :from";
    replacements.from = from;
  }
  if (to) {
    where += " AND m.movement_date <= :to";
    replacements.to = to;
  }
  if (search) {
    where += " AND (p.name ILIKE :search OR v.sku ILIKE :search)";
    replacements.search = `%${search.replace(/[%_\\]/g, "\\$&")}%`;
  }
  const from_ = `FROM stock_movements m
    JOIN product_variants v ON v.id = m.variant_id
    JOIN products p ON p.id = m.product_id
    LEFT JOIN users u ON u.id = m.created_by ${where}`;

  const [rows, [{ count }]] = await Promise.all([
    sequelize.query(
      `SELECT m.id, m.type, m.reason, m.quantity_change AS "quantityChange", m.quantity_before AS "quantityBefore",
              m.quantity_after AS "quantityAfter", m.movement_date AS "movementDate", m.note, m.reference_type AS "referenceType",
              m.reference_id AS "referenceId", m.created_at AS "createdAt",
              v.id AS "variantId", v.name AS "variantName", v.pack_size AS "packSize", v.sku, p.id AS "productId", p.name AS "productName", p.unit,
              u.id AS "userId", u.name AS "userName", u.email AS "userEmail"
       ${from_} ORDER BY m.created_at DESC, m.id DESC LIMIT :limit OFFSET :offset`,
      { replacements, type: QueryTypes.SELECT }
    ),
    sequelize.query(`SELECT COUNT(*)::int AS count ${from_}`, { replacements, type: QueryTypes.SELECT }),
  ]);

  return {
    shopId: shop,
    movements: rows.map((r) => ({
      id: r.id,
      type: r.type,
      reason: r.reason,
      quantityChange: qty(r.quantityChange),
      quantityBefore: qty(r.quantityBefore),
      quantityAfter: qty(r.quantityAfter),
      movementDate: r.movementDate,
      note: r.note,
      reference: r.referenceType ? { type: r.referenceType, id: r.referenceId } : null,
      createdAt: r.createdAt,
      product: { id: r.productId, name: r.productName, unit: r.unit },
      variant: { id: r.variantId, name: r.variantName || `${Number(r.packSize)} ${r.unit}`, sku: r.sku },
      user: r.userId ? { id: r.userId, name: r.userName || r.userEmail } : null,
    })),
    pagination: { page, limit, total: count, pages: Math.max(1, Math.ceil(count / limit)) },
  };
};
