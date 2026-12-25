import { Op, QueryTypes } from "sequelize";
import { today } from "../../../core/validation.js";
import sequelize from "../../../config/db.js";
import { StockItem, StockBatch, StockMovement, InventorySetting } from "../models/index.js";
import { resolveActorShop } from "../../shops/index.js";
import { ProductVariant, Product } from "../../products/index.js";
import { descendantIds } from "../../categories/index.js";
import AppError from "../../../core/AppError.js";
import { todayInIndia } from "../../invoices/services/invoiceMath.js"; // pure (sirf tareekh ka hisaab)
import { qty, isExpired, stockState, planRemoval } from "./batchMath.js";
import { TODAY_SQL } from "../config/batch.sql.js";

// Stock hamesha kisi shop ka (shop + pack size / variant):
//   platform (SUPER_ADMIN) -> shop chunni zaroori (?shopId= / body.shopId)
//   shop (SHOP_ADMIN)      -> hamesha apni shop
// Shop ke paas: global catalog ke pack + apne products ke pack.

/** Kis shop ka stock: shop admin apni; platform ko batani padegi (shops module ka niyam) */
const resolveShop = resolveActorShop;

/** Variant is shop ka (global catalog ya shop ka apna product) ho tabhi */
export const findVariantForShop = async (variantId, shopId, transaction) => {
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
export const lockItem = async (shopId, variant, transaction) => {
  await StockItem.findOrCreate({
    where: { shopId, variantId: variant.id },
    defaults: { shopId, variantId: variant.id, productId: variant.productId },
    transaction,
  });
  return StockItem.findOne({ where: { shopId, variantId: variant.id }, lock: transaction.LOCK.UPDATE, transaction });
};

/** Apni transaction ho to usi mein, warna nayi */
const inTransaction = (transaction, fn) => (transaction ? fn(transaction) : sequelize.transaction(fn));

// ---------- batch ----------
/** Item ke batches jinme maal hai (item pehle se LOCK ho) */
export const loadBatches = (stockItemId, transaction) => StockBatch.findAll({ where: { stockItemId, quantity: { [Op.gt]: 0 } }, transaction });

const batchNotFound = () => new AppError("Batch not found", 404, { code: "BATCH_NOT_FOUND" });
const findBatch = async (item, batchId, transaction) => {
  const batch = await StockBatch.findOne({ where: { id: batchId, stockItemId: item.id }, transaction });
  if (!batch) throw batchNotFound();
  return batch;
};

/** Batch number is pack mein pehle se ho to wahi (tareekh mel khani chahiye), warna naya. Item LOCK ke andar. */
const upsertBatch = async (item, details, { quantity, userId }, transaction) => {
  const existing = await StockBatch.findOne({
    where: { stockItemId: item.id, [Op.and]: sequelize.where(sequelize.fn("LOWER", sequelize.col("batch_number")), details.batchNumber.toLowerCase()) },
    transaction,
  });
  if (!existing) {
    return StockBatch.create(
      {
        stockItemId: item.id,
        shopId: item.shopId,
        productId: item.productId,
        variantId: item.variantId,
        batchNumber: details.batchNumber,
        mfgDate: details.mfgDate || null,
        expiryDate: details.expiryDate || null,
        purchasePrice: details.purchasePrice ?? null,
        sellingPrice: details.sellingPrice ?? null,
        createdBy: userId,
      },
      { transaction }
    );
  }
  const changes = {};
  for (const field of ["mfgDate", "expiryDate"]) {
    if (!details[field]) continue;
    if (existing[field] && existing[field] !== details[field]) {
      const err = new AppError("This batch number already exists with other dates", 409, { code: "BATCH_DATES_MISMATCH", params: { batchNumber: existing.batchNumber } });
      err.details = { [field]: "BATCH_DATES_MISMATCH" };
      throw err;
    }
    if (!existing[field]) changes[field] = details[field];
  }
  if (details.sellingPrice != null) changes.sellingPrice = details.sellingPrice;
  if (details.purchasePrice != null) {
    // Wahi batch dobara aaya: kharid daam ka ausat (maatra ke hisaab se)
    const old = qty(existing.quantity);
    const total = old + qty(quantity);
    changes.purchasePrice =
      existing.purchasePrice === null || total <= 0 ? details.purchasePrice : Math.round(((Number(existing.purchasePrice) * old + details.purchasePrice * qty(quantity)) / total) * 100) / 100;
  }
  if (changes.expiryDate) changes.expiryAlertStage = null;
  if (Object.keys(changes).length) await existing.update(changes, { transaction });
  return existing;
};

const insufficient = (available) => new AppError("Not enough stock", 409, { code: "STOCK_INSUFFICIENT", params: { available: Math.max(0, qty(available)) } });

/** Minus stock tabhi jab setting ho AUR koi expired maal na pada ho (expired ke badle "minus" bikri nahi) */
const negativeAllowed = (settings, state) => settings.allowNegativeStock && state.expired <= 0;

/** Plan -> badlaav; jo kahin nahi mila (short) wo bina batch ke khate mein minus (ek hi line) */
const toChanges = (plan, short, byId) => {
  const loose = qty(plan.filter((p) => !p.batchId).reduce((s, p) => s + p.quantity, 0) + short);
  const changes = plan.filter((p) => p.batchId).map((p) => ({ batch: byId.get(p.batchId), change: -p.quantity }));
  if (loose > 0) changes.push({ batch: null, change: -loose });
  return changes;
};

/** Ghatana: kis batch se kitna -> [{ batch | null, change }] (jaanch ke saath) */
const planRemove = async ({ item, batches, state, settings, reason, quantity, batchId, allocations }, transaction) => {
  const today = todayInIndia();
  const sale = reason === "sale";
  const reserved = qty(item.reserved);
  const byId = new Map(batches.map((b) => [b.id, b]));
  let plan = allocations;
  let short = 0;

  if (!plan && batchId) {
    const batch = byId.get(batchId) || (await findBatch(item, batchId, transaction));
    if (sale && isExpired(batch, today)) throw new AppError("This batch has expired", 409, { code: "BATCH_EXPIRED", params: { batchNumber: batch.batchNumber } });
    if (qty(batch.quantity) < quantity) throw insufficient(batch.quantity);
    byId.set(batch.id, batch);
    plan = [{ batchId: batch.id, quantity }];
  } else if (!plan) {
    ({ allocations: plan, short } = planRemoval({ batches, unbatched: state.unbatched, quantity, today, mode: sale ? "sale" : reason === "expired" ? "expired" : "adjust" }));
  }

  const allowNegative = sale ? negativeAllowed(settings, state) : settings.allowNegativeStock;
  if (!allowNegative) {
    // Bikne layak maal orders ke liye rakhe (reserved) se neeche nahi; expired maal hatane par ye rok nahi
    const fresh = qty(plan.filter((p) => !p.batchId || !isExpired(byId.get(p.batchId), today)).reduce((s, p) => s + p.quantity, 0));
    if (short > 0 || (fresh > 0 && qty(state.sellable - fresh) < reserved)) throw insufficient(state.sellable - reserved);
  }
  return toChanges(plan, short, byId);
};

// ---------- Aage ke modules ke liye (purchases, orders, pos) + is module ke APIs ----------
/**
 * Stock badlo aur itihaas mein darj karo.
 *   type: "add" | "remove" | "set" (gina hua number)
 *   await applyStockMovement({ shopId, variantId, type: "remove", reason: "sale", quantity: 2,
 *                              referenceType: "order", referenceId: 55, userId }, { transaction })
 * Batch (marzi):
 *   add    -> batch: { batchNumber, mfgDate, expiryDate, purchasePrice, sellingPrice } ya batchId; na ho to bina batch ka maal
 *   remove -> batchId (wahi batch) ya allocations [{ batchId, quantity }] (pehle se tay, item LOCK ke andar);
 *             na ho to apne aap: bikri = sabse pehle khatam hone wala (FEFO), expired kabhi nahi
 *   set    -> batchId ho to us batch ki ginti, warna kul ginti
 * Har batch ki alag movement row. Minus stock: setting allowNegativeStock na ho to STOCK_INSUFFICIENT.
 */
export const applyStockMovement = (entry, { transaction } = {}) =>
  inTransaction(transaction, async (t) => {
    const { shopId, variantId, type, reason, note, movementDate, referenceType, referenceId, userId, batchId, batch: details, allocations } = entry;
    const quantity = qty(entry.quantity);
    const variant = await findVariantForShop(variantId, shopId, t);
    const settings = await loadSettings(shopId, t);
    const item = await lockItem(shopId, variant, t);
    const batches = await loadBatches(item.id, t);
    const state = stockState(qty(item.quantity), batches, todayInIndia());
    const before = qty(item.quantity);
    const reserved = qty(item.reserved);

    let changes;
    if (type === "add") {
      const batch = details ? await upsertBatch(item, details, { quantity, userId }, t) : batchId ? await findBatch(item, batchId, t) : null;
      changes = [{ batch, change: quantity }];
    } else if (type === "remove") {
      changes = await planRemove({ item, batches, state, settings, reason, quantity, batchId, allocations }, t);
    } else {
      const batch = batchId ? batches.find((b) => b.id === batchId) || (await findBatch(item, batchId, t)) : null;
      const change = qty(quantity - (batch ? qty(batch.quantity) : before));
      const expiredBatch = batch && isExpired(batch, todayInIndia());
      if (!settings.allowNegativeStock && !expiredBatch) {
        const after = qty(before + change);
        if ((!batch && after < reserved) || (change < 0 && batch && qty(state.sellable + change) < reserved)) {
          throw new AppError("Stock cannot be below reserved quantity", 409, { code: "STOCK_BELOW_RESERVED", params: { reserved } });
        }
      }
      if (batch || change >= 0) changes = [{ batch, change }];
      else {
        const { allocations: plan, short } = planRemoval({ batches, unbatched: state.unbatched, quantity: -change, today: todayInIndia(), mode: "adjust" });
        changes = toChanges(plan, short, new Map(batches.map((b) => [b.id, b])));
      }
    }

    let running = before;
    let movement;
    const used = [];
    for (const { batch, change } of changes) {
      const next = qty(running + change);
      if (batch && change !== 0) await batch.update({ quantity: qty(qty(batch.quantity) + change) }, { transaction: t });
      movement = await StockMovement.create(
        {
          stockItemId: item.id,
          shopId,
          productId: variant.productId,
          variantId: variant.id,
          batchId: batch?.id ?? null,
          batchQuantityAfter: batch ? qty(batch.quantity) : null,
          type,
          reason,
          quantityChange: change,
          quantityBefore: running,
          quantityAfter: next,
          movementDate: movementDate || today(),
          note,
          referenceType,
          referenceId,
          createdBy: userId,
        },
        { transaction: t }
      );
      used.push({ batchId: batch?.id ?? null, batchNumber: batch?.batchNumber ?? null, expiryDate: batch?.expiryDate ?? null, quantity: Math.abs(change) });
      running = next;
    }
    await item.update({ quantity: running, lastMovementAt: new Date() }, { transaction: t });
    return { item, movement, batches: used };
  });

/**
 * Ek reference (jaise order) ka nikla hua maal wapas - USI batch mein jahan se nikla tha. Jitna pehle wapas aa
 * chuka wo dobara nahi (movements ka jod dekhkar). Order row LOCK ke andar bulao.
 */
export const returnReferenceStock = async ({ shopId, referenceType, referenceId, reason, note, userId }, { transaction }) => {
  const rows = await sequelize.query(
    `SELECT variant_id AS "variantId", batch_id AS "batchId", -SUM(quantity_change) AS quantity
     FROM stock_movements WHERE shop_id = :shopId AND reference_type = :referenceType AND reference_id = :referenceId
     GROUP BY variant_id, batch_id HAVING SUM(quantity_change) < 0 ORDER BY variant_id, batch_id`,
    { replacements: { shopId, referenceType, referenceId }, type: QueryTypes.SELECT, transaction }
  );
  for (const r of rows) {
    await applyStockMovement({ shopId, variantId: r.variantId, batchId: r.batchId, type: "add", reason, quantity: qty(r.quantity), note, referenceType, referenceId, userId }, { transaction });
  }
  return rows.length;
};

/** Pos module: packs LOCK (id ke kram mein: deadlock nahi) + unka maal -> Map(variantId -> { item, batches, state, allowNegative }) */
export const lockStockForSale = async (shopId, variantIds, { transaction }) => {
  const settings = await loadSettings(shopId, transaction);
  const today = todayInIndia();
  const map = new Map();
  for (const id of [...new Set(variantIds)].sort((a, b) => a - b)) {
    const item = await lockItem(shopId, await findVariantForShop(id, shopId, transaction), transaction);
    const batches = await loadBatches(item.id, transaction);
    const state = stockState(qty(item.quantity), batches, today);
    map.set(id, { batches, state, reserved: qty(item.reserved), allowNegative: negativeAllowed(settings, state) });
  }
  return map;
};

/** Wahi, bina LOCK / bina row banaye (sirf dekhna: bill ka hisaab dikhana) */
export const readStockForSale = async (shopId, variantIds) => {
  const settings = await loadSettings(shopId);
  const today = todayInIndia();
  const items = await StockItem.findAll({ where: { shopId, variantId: variantIds } });
  const batches = await StockBatch.findAll({ where: { stockItemId: items.map((i) => i.id), quantity: { [Op.gt]: 0 } } });
  return new Map(
    variantIds.map((id) => {
      const item = items.find((i) => i.variantId === id);
      const own = item ? batches.filter((b) => b.stockItemId === item.id) : [];
      const state = stockState(qty(item?.quantity), own, today);
      return [id, { batches: own, state, reserved: qty(item?.reserved), allowNegative: negativeAllowed(settings, state) }];
    })
  );
};

/** Orders module: order ke liye maal rakh do (available ghatta hai, haath ka stock nahi). Expired maal nahi ginta.
 *  force: jaanch nahi (delivery fail hoke lauta maal - wo order ka hi hai) */
export const reserveStock = ({ shopId, variantId, quantity }, { transaction, force = false } = {}) =>
  inTransaction(transaction, async (t) => {
    const variant = await findVariantForShop(variantId, shopId, t);
    const settings = await loadSettings(shopId, t);
    const item = await lockItem(shopId, variant, t);
    const state = stockState(qty(item.quantity), await loadBatches(item.id, t), todayInIndia());
    const available = qty(state.sellable - qty(item.reserved));
    if (!force && !negativeAllowed(settings, state) && available < qty(quantity)) throw insufficient(available);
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
  LEFT JOIN LATERAL (
    SELECT SUM(b.quantity) AS batched, SUM(b.quantity) FILTER (WHERE b.expiry_date < ${TODAY_SQL}) AS expired,
           MIN(b.expiry_date) FILTER (WHERE b.expiry_date >= ${TODAY_SQL}) AS next_expiry
    FROM stock_batches b WHERE b.stock_item_id = s.id AND b.quantity > 0
  ) bx ON TRUE
  WHERE (p.shop_id IS NULL OR p.shop_id = :shopId)`;

// List / ginti mein global pack tabhi jab shop ne joda ho (apna daam rakha ya stock hai) - poora catalog har shop mein nahi
const CARRIED_SQL = ` AND (p.shop_id = :shopId OR s.id IS NOT NULL OR EXISTS (SELECT 1 FROM variant_shop_prices sp WHERE sp.variant_id = v.id AND sp.shop_id = :shopId))`;

// Bikne layak: haath ka - expired batches - orders ke liye rakha
const AVAILABLE = "(COALESCE(s.quantity, 0) - COALESCE(bx.expired, 0) - COALESCE(s.reserved, 0))";
const MIN_LEVEL = "COALESCE(s.min_stock, st.default_min_stock, 0)";

const selectSql = `
  SELECT v.id AS "variantId", v.name AS "variantName", v.pack_size AS "packSize", v.sku, v.barcode, v.status AS "variantStatus",
         p.id AS "productId", p.name AS "productName", p.unit, p.status AS "productStatus", p.shop_id AS "productShopId",
         (SELECT i.url FROM product_images i WHERE i.product_id = p.id ORDER BY i.sort_order, i.id LIMIT 1) AS "imageUrl",
         COALESCE(s.quantity, 0) AS quantity, COALESCE(s.reserved, 0) AS reserved, ${AVAILABLE} AS available,
         COALESCE(bx.expired, 0) AS expired, COALESCE(bx.batched, 0) AS batched, bx.next_expiry::text AS "nextExpiry",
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
    expired: qty(r.expired), // expired batches: bikta nahi
    unbatched: qty(Number(r.quantity) - Number(r.batched)), // jis maal ka batch darj nahi
    nextExpiry: r.nextExpiry, // agla khatam hone wala batch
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
export const listMovements = async (actor, { shopId, variantId, batchId, type, reason, from, to, search, page = 1, limit = 20 }) => {
  const shop = await resolveShop(actor, shopId);
  const replacements = { shopId: shop, limit, offset: (page - 1) * limit };
  let where = "WHERE m.shop_id = :shopId";
  if (variantId) {
    where += " AND m.variant_id = :variantId";
    replacements.variantId = variantId;
  }
  if (batchId) {
    where += " AND m.batch_id = :batchId";
    replacements.batchId = batchId;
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
    where += " AND (p.name ILIKE :search OR v.sku ILIKE :search OR b.batch_number ILIKE :search)";
    replacements.search = `%${search.replace(/[%_\\]/g, "\\$&")}%`;
  }
  const from_ = `FROM stock_movements m
    JOIN product_variants v ON v.id = m.variant_id
    JOIN products p ON p.id = m.product_id
    LEFT JOIN stock_batches b ON b.id = m.batch_id
    LEFT JOIN users u ON u.id = m.created_by ${where}`;

  const [rows, [{ count }]] = await Promise.all([
    sequelize.query(
      `SELECT m.id, m.type, m.reason, m.quantity_change AS "quantityChange", m.quantity_before AS "quantityBefore",
              m.quantity_after AS "quantityAfter", m.movement_date AS "movementDate", m.note, m.reference_type AS "referenceType",
              m.reference_id AS "referenceId", m.created_at AS "createdAt",
              v.id AS "variantId", v.name AS "variantName", v.pack_size AS "packSize", v.sku, p.id AS "productId", p.name AS "productName", p.unit,
              b.id AS "batchId", b.batch_number AS "batchNumber", b.expiry_date::text AS "expiryDate", m.batch_quantity_after AS "batchQuantityAfter",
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
      batch: r.batchId ? { id: r.batchId, batchNumber: r.batchNumber, expiryDate: r.expiryDate, quantityAfter: qty(r.batchQuantityAfter) } : null,
      user: r.userId ? { id: r.userId, name: r.userName || r.userEmail } : null,
    })),
    pagination: { page, limit, total: count, pages: Math.max(1, Math.ceil(count / limit)) },
  };
};
