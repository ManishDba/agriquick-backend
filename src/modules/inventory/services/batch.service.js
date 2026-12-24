import { Op, QueryTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import AppError from "../../../core/AppError.js";
import { StockBatch } from "../models/index.js";
import { resolveActorShop } from "../../shops/index.js";
import { todayInIndia } from "../../invoices/services/invoiceMath.js";
import { applyStockMovement, findVariantForShop, lockItem, loadBatches } from "./inventory.service.js";
import { qty, stockState, daysLeft } from "./batchMath.js";
import { TODAY_SQL } from "../config/batch.sql.js";
import { EXPIRY_ALERT_DAYS } from "../config/inventory.options.js";
import { emitBatchesExpiring } from "./batchEvents.js";

// Batches: list + expiry ki ginti, purane stock ko batch dena, jaankari sudhaarna, expiry ki suchna.
// Batch ki maatra yahan nahi badalti: hamesha applyStockMovement (inventory.service).

const money = (v) => (v === null || v === undefined ? null : Math.round(Number(v) * 100) / 100);
const [D30, D15, D7] = EXPIRY_ALERT_DAYS;

const DAYS = `(b.expiry_date - ${TODAY_SQL})`;
const STATUS_WHERE = {
  expired: `${DAYS} < 0`,
  d7: `${DAYS} BETWEEN 0 AND ${D7}`,
  d15: `${DAYS} BETWEEN ${D7 + 1} AND ${D15}`,
  d30: `${DAYS} BETWEEN ${D15 + 1} AND ${D30}`,
  ok: `${DAYS} > ${D30}`,
  no_expiry: "b.expiry_date IS NULL",
  expiring: `${DAYS} <= ${D30}`, // expired + 30 din ke andar
};

const statusOf = (days) => (days === null ? "no_expiry" : days < 0 ? "expired" : days <= D7 ? "d7" : days <= D15 ? "d15" : days <= D30 ? "d30" : "ok");

const SELECT = `
  SELECT b.id, b.batch_number AS "batchNumber", b.mfg_date::text AS "mfgDate", b.expiry_date::text AS "expiryDate",
         b.purchase_price AS "purchasePrice", b.selling_price AS "sellingPrice", b.quantity, b.created_at AS "createdAt",
         v.id AS "variantId", v.name AS "variantName", v.pack_size AS "packSize", v.sku, v.barcode, p.id AS "productId", p.name AS "productName", p.unit`;
const FROM = `
  FROM stock_batches b JOIN product_variants v ON v.id = b.variant_id JOIN products p ON p.id = b.product_id
  WHERE b.shop_id = :shopId`;

const serialize = (r, today) => {
  const days = daysLeft(r.expiryDate, today);
  return {
    id: r.id,
    batchNumber: r.batchNumber,
    mfgDate: r.mfgDate,
    expiryDate: r.expiryDate,
    daysLeft: days,
    status: statusOf(days),
    purchasePrice: money(r.purchasePrice),
    sellingPrice: money(r.sellingPrice),
    quantity: qty(r.quantity),
    product: { id: r.productId, name: r.productName, unit: r.unit },
    variant: { id: r.variantId, name: r.variantName || `${Number(r.packSize)} ${r.unit}`, sku: r.sku, barcode: r.barcode },
    createdAt: r.createdAt,
  };
};

export const listBatches = async (actor, { shopId: raw, search, status, variantId, includeEmpty, page = 1, limit = 20 }) => {
  const shopId = await resolveActorShop(actor, raw);
  const replacements = { shopId, limit, offset: (page - 1) * limit };
  let where = includeEmpty ? "" : " AND b.quantity > 0";
  if (status) where += ` AND ${STATUS_WHERE[status]}`;
  if (variantId) {
    where += " AND b.variant_id = :variantId";
    replacements.variantId = variantId;
  }
  if (search) {
    where += " AND (p.name ILIKE :search OR b.batch_number ILIKE :search OR v.sku ILIKE :search OR v.barcode ILIKE :search)";
    replacements.search = `%${search.replace(/[%_\\]/g, "\\$&")}%`;
  }
  const [rows, [{ count }]] = await Promise.all([
    sequelize.query(`${SELECT} ${FROM}${where} ORDER BY (b.quantity > 0) DESC, b.expiry_date ASC NULLS LAST, p.name, b.id LIMIT :limit OFFSET :offset`, { replacements, type: QueryTypes.SELECT }),
    sequelize.query(`SELECT COUNT(*)::int AS count ${FROM}${where}`, { replacements, type: QueryTypes.SELECT }),
  ]);
  const today = todayInIndia();
  return { shopId, batches: rows.map((r) => serialize(r, today)), pagination: { page, limit, total: count, pages: Math.max(1, Math.ceil(count / limit)) } };
};

/** Expiry ke cards: har haalat ke kitne batch, kitna maal, kitne ka (kharid daam) + kitne pack ka batch darj nahi */
export const batchSummary = async (actor, { shopId: raw }) => {
  const shopId = await resolveActorShop(actor, raw);
  const keys = ["expired", "d7", "d15", "d30", "ok", "no_expiry"];
  const columns = keys.map(
    (k) => `COUNT(*) FILTER (WHERE ${STATUS_WHERE[k]})::int AS "${k}Count",
      COALESCE(SUM(b.quantity) FILTER (WHERE ${STATUS_WHERE[k]}), 0) AS "${k}Quantity",
      COALESCE(SUM(b.quantity * COALESCE(b.purchase_price, 0)) FILTER (WHERE ${STATUS_WHERE[k]}), 0) AS "${k}Value"`
  );
  const [[row], [loose]] = await Promise.all([
    sequelize.query(`SELECT COUNT(*)::int AS total, ${columns.join(", ")} FROM stock_batches b WHERE b.shop_id = :shopId AND b.quantity > 0`, { replacements: { shopId }, type: QueryTypes.SELECT }),
    sequelize.query(
      `SELECT COUNT(*)::int AS packs FROM stock_items s
       WHERE s.shop_id = :shopId AND s.quantity > COALESCE((SELECT SUM(b.quantity) FROM stock_batches b WHERE b.stock_item_id = s.id), 0)`,
      { replacements: { shopId }, type: QueryTypes.SELECT }
    ),
  ]);
  return {
    shopId,
    total: row.total,
    statuses: Object.fromEntries(keys.map((k) => [k, { count: row[`${k}Count`], quantity: qty(row[`${k}Quantity`]), value: money(row[`${k}Value`]) }])),
    unbatchedPacks: loose.packs,
  };
};

const getBatch = async (shopId, id) => {
  const [row] = await sequelize.query(`${SELECT} ${FROM} AND b.id = :id`, { replacements: { shopId, id }, type: QueryTypes.SELECT });
  return serialize(row, todayInIndia());
};

/**
 * Naya batch haath se:
 *   new      -> naya maal (kul stock badhega, wajah "opening")
 *   existing -> jo maal pada hai (batch darj nahi) usme se itna is batch ka: kul stock wahi rehta hai
 */
export const createBatch = async (actor, variantId, { shopId: raw, mode, quantity, ...details }) => {
  const shopId = await resolveActorShop(actor, raw);
  const id = await sequelize.transaction(async (transaction) => {
    if (mode === "new") {
      const { batches } = await applyStockMovement({ shopId, variantId, type: "add", reason: "opening", quantity, batch: details, userId: actor.id }, { transaction });
      return batches[0].batchId;
    }
    const variant = await findVariantForShop(variantId, shopId, transaction);
    const item = await lockItem(shopId, variant, transaction);
    const total = qty(item.quantity);
    const { unbatched } = stockState(total, await loadBatches(item.id, transaction), todayInIndia());
    if (quantity > unbatched) {
      const err = new AppError("More than the stock without a batch", 409, { code: "BATCH_EXCEEDS_UNBATCHED", params: { available: Math.max(0, unbatched) } });
      err.details = { quantity: "BATCH_EXCEEDS_UNBATCHED" };
      throw err;
    }
    // Do kadam (bina batch se nikla, batch mein aaya): kul stock ka farak 0, itihaas mein dono dikhte hain
    const move = { shopId, variantId, reason: "batch_assigned", quantity, userId: actor.id };
    const { batches } = await applyStockMovement({ ...move, type: "add", batch: details }, { transaction });
    await applyStockMovement({ ...move, type: "remove", allocations: [{ batchId: null, quantity }] }, { transaction });
    return batches[0].batchId;
  });
  return getBatch(shopId, id);
};

export const updateBatch = async (actor, id, { shopId: raw, ...changes }) => {
  // Shop admin: apni; platform: batch ki shop
  const found = await StockBatch.findByPk(id, { attributes: ["id", "shopId"] });
  const shopId = await resolveActorShop(actor, raw ?? found?.shopId);
  if (!found || found.shopId !== shopId) throw new AppError("Batch not found", 404, { code: "BATCH_NOT_FOUND" });
  await sequelize.transaction(async (transaction) => {
    const batch = await StockBatch.findByPk(id, { lock: transaction.LOCK.UPDATE, transaction });
    const next = { mfgDate: batch.mfgDate, expiryDate: batch.expiryDate, ...changes };
    if (next.mfgDate && next.expiryDate && next.expiryDate <= next.mfgDate) {
      const err = new AppError("Expiry must be after manufacturing date", 400, { code: "EXPIRY_BEFORE_MFG" });
      err.details = { expiryDate: "EXPIRY_BEFORE_MFG" };
      throw err;
    }
    if (changes.batchNumber) {
      const clash = await StockBatch.findOne({
        where: { stockItemId: batch.stockItemId, id: { [Op.ne]: id }, [Op.and]: sequelize.where(sequelize.fn("LOWER", sequelize.col("batch_number")), changes.batchNumber.toLowerCase()) },
        attributes: ["id"],
        transaction,
      });
      if (clash) {
        const err = new AppError("This batch number already exists", 409, { code: "BATCH_NUMBER_TAKEN" });
        err.details = { batchNumber: "BATCH_NUMBER_TAKEN" };
        throw err;
      }
    }
    if (changes.expiryDate !== undefined && changes.expiryDate !== batch.expiryDate) changes.expiryAlertStage = null; // nayi tareekh: suchna phir se
    await batch.update(changes, { transaction });
  });
  return getBatch(shopId, id);
};

/**
 * Expiry ki suchna: jo batch 30 / 15 / 7 din ki seema ya expiry paar kare, har seema par EK baar.
 * Ek hi UPDATE mein nishaan lagta hai (do server / dobara chalna = dobara suchna nahi). Shop ko ek jodi hui suchna.
 */
export const runExpirySweep = async ({ shopId } = {}) => {
  const STAGE = `(CASE WHEN ${DAYS} < 0 THEN 0 WHEN ${DAYS} <= ${D7} THEN ${D7} WHEN ${DAYS} <= ${D15} THEN ${D15} ELSE ${D30} END)`;
  return sequelize.transaction(async (transaction) => {
    const rows = await sequelize.query(
      `UPDATE stock_batches b SET expiry_alert_stage = ${STAGE}
       FROM products p, shops s
       WHERE p.id = b.product_id AND s.id = b.shop_id AND s.status = 'active' AND b.quantity > 0 AND ${DAYS} <= ${D30}
         AND (b.expiry_alert_stage IS NULL OR b.expiry_alert_stage > ${STAGE}) ${shopId ? "AND b.shop_id = :shopId" : ""}
       RETURNING b.id, b.shop_id AS "shopId", b.expiry_alert_stage AS stage, p.name AS "productName"`,
      { replacements: { shopId }, type: QueryTypes.SELECT, transaction }
    );
    const groups = new Map();
    for (const r of rows) {
      const key = `${r.shopId}:${r.stage}`;
      if (!groups.has(key)) groups.set(key, { shopId: r.shopId, days: r.stage, batches: [] });
      groups.get(key).batches.push(r);
    }
    for (const g of groups.values()) await emitBatchesExpiring(g, { transaction });
    return rows.length;
  });
};

