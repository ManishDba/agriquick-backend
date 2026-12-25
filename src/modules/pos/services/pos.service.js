import { QueryTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import AppError from "../../../core/AppError.js";
import { Shop, resolveActorShop } from "../../shops/index.js";
import { linkBarcode } from "../../products/index.js";
import { loadVariantRows, packName } from "../../cart/index.js";
import { lockStockForSale, readStockForSale, planRemoval, isExpired } from "../../inventory/index.js";
import { Order, getOrder, createCounterOrder, completeCounterOrder } from "../../orders/index.js";
import { recordPayment, checkoutOptionsForShop, assertCheckoutMethod, listActiveAccounts } from "../../payments/index.js";
import { KhataAccount } from "../../khata/index.js";
import { Invoice } from "../../invoices/index.js";
import { isFeatureEnabled } from "../../../config/features.js";
import { todayInIndia } from "../../invoices/services/invoiceMath.js";
import { calcOrder } from "../../orders/services/order.service.js";
import { LIMITS, WALK_IN_NAME } from "../config/pos.options.js";

// Counter billing. Naya hisaab yahan KUCH nahi: daam cart / catalog ka, stock + batch inventory ka, bill orders + invoices ka,
// paisa payments ka, udhaar khata ka. Ye module sirf in sabko EK transaction mein jodta hai.

const money = (v) => Math.round(Number(v || 0) * 100) / 100;
const fieldError = (status, code, path, params) => {
  const err = new AppError(code, status, { code, params });
  err.details = { [path]: code };
  return err;
};

// ---------- product (scan + khoj) ----------
/** Bikne layak packs, batches ke saath. FEFO: `batches` pehle khatam hone wale se */
const productRows = async (shopId, variantIds) => {
  if (!variantIds.length) return [];
  const [rows, stock] = await Promise.all([loadVariantRows(shopId, { variantIds }), readStockForSale(shopId, variantIds)]);
  const byId = new Map(rows.map((r) => [r.variantId, r]));
  const today = todayInIndia();
  return variantIds
    .filter((id) => byId.has(id))
    .map((id) => {
      const r = byId.get(id);
      const { batches, state, reserved, allowNegative } = stock.get(id);
      return {
        variantId: id,
        productId: r.productId,
        name: r.productName,
        pack: packName(r),
        sku: r.sku,
        image: r.image,
        price: r.price,
        mrp: r.mrp,
        offPercent: r.offPercent,
        sellable: r.sellable,
        available: Math.max(0, Math.floor(state.sellable - reserved)),
        allowNegative,
        expired: state.expired,
        batches: batches
          .slice()
          .sort((a, b) => (a.expiryDate || "9999").localeCompare(b.expiryDate || "9999") || a.id - b.id)
          .map((b) => ({ id: b.id, batchNumber: b.batchNumber, expiryDate: b.expiryDate, quantity: Number(b.quantity), price: b.sellingPrice === null ? r.price : money(b.sellingPrice), expired: isExpired(b, today) })),
      };
    });
};

/** Haath se khoj (naam / SKU / barcode): sirf jo shop mein bikta hai; khoj khaali ho to zyada bikne wale */
export const searchProducts = async (actor, { shopId: raw, search }) => {
  const shopId = await resolveActorShop(actor, raw);
  const replacements = { shopId, limit: LIMITS.search, search: search ? `%${search.replace(/[%_\\]/g, "\\$&")}%` : null };
  const rows = await sequelize.query(
    `SELECT v.id FROM product_variants v
     JOIN products p ON p.id = v.product_id
     LEFT JOIN variant_shop_prices sp ON sp.variant_id = v.id AND sp.shop_id = :shopId AND p.shop_id IS NULL
     LEFT JOIN stock_items s ON s.variant_id = v.id AND s.shop_id = :shopId
     WHERE (p.shop_id IS NULL OR p.shop_id = :shopId) AND p.status = 'active' AND v.status = 'active' AND COALESCE(sp.is_available, TRUE)
       AND (p.shop_id IS NOT NULL OR sp.id IS NOT NULL OR s.id IS NOT NULL)
       AND COALESCE(sp.selling_price, v.selling_price) IS NOT NULL AND p.gst_rate IS NOT NULL
       ${search ? "AND (p.name ILIKE :search OR v.sku ILIKE :search OR v.barcode ILIKE :search OR sp.barcode ILIKE :search)" : ""}
     ORDER BY (COALESCE(s.quantity, 0) > 0) DESC,
       (SELECT COALESCE(SUM(oi.quantity), 0) FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE oi.variant_id = v.id AND o.shop_id = :shopId AND o.status <> 'CANCELLED') DESC,
       p.name, v.sort_order, v.id LIMIT :limit`,
    { replacements, type: QueryTypes.SELECT }
  );
  return { shopId, products: await productRows(shopId, rows.map((r) => r.id)) };
};

/** Ek hi barcode do roop mein padha jaata hai: UPC 12 ank = EAN-13 mein aage 0 (scanner / camera par nirbhar) */
const sameBarcodes = (code) => (/^\d{12}$/.test(code) ? [code, `0${code}`] : /^0\d{12}$/.test(code) ? [code, code.slice(1)] : [code]);

/** Scan: barcode bilkul wahi (shop ka joda hua > shop ka product > catalog), warna SKU. Na mile: BARCODE_NOT_FOUND */
export const lookupCode = async (actor, { shopId: raw, code }) => {
  const shopId = await resolveActorShop(actor, raw);
  const [row] = await sequelize.query(
    `SELECT v.id FROM product_variants v
     JOIN products p ON p.id = v.product_id
     LEFT JOIN variant_shop_prices sp ON sp.variant_id = v.id AND sp.shop_id = :shopId
     WHERE (p.shop_id IS NULL OR p.shop_id = :shopId) AND (sp.barcode IN (:codes) OR v.barcode IN (:codes) OR UPPER(v.sku) = UPPER(:code))
     ORDER BY (sp.barcode IS NOT DISTINCT FROM :code) DESC, (v.barcode IS NOT DISTINCT FROM :code) DESC, p.shop_id NULLS LAST, v.id LIMIT 1`,
    { replacements: { shopId, code, codes: sameBarcodes(code) }, type: QueryTypes.SELECT }
  );
  if (!row) throw new AppError("No product has this barcode", 404, { code: "BARCODE_NOT_FOUND", params: { code } });
  const [product] = await productRows(shopId, [row.id]);
  if (!product.sellable) throw new AppError("This product is not for sale at this shop", 409, { code: "PRODUCT_UNAVAILABLE", params: { name: product.name } });
  return { shopId, product };
};

export const linkScannedBarcode = async (actor, { shopId: raw, variantId, barcode }) => {
  const shopId = await resolveActorShop(actor, raw);
  const [row] = await loadVariantRows(shopId, { variantIds: [variantId] });
  if (!row?.sellable) throw new AppError("Product pack not found", 404, { code: "VARIANT_NOT_FOUND" }); // jo shop mein bikta hai usi se
  await linkBarcode(shopId, variantId, barcode);
  return lookupCode(actor, { shopId, code: barcode });
};

// ---------- hisaab ----------
/**
 * Bill ki lines: har pack ke batch tay karo aur daam lagao.
 *   batch chuna ho -> wahi (expired nahi, utna maal ho)
 *   nahi          -> FEFO; alag daam wale batch alag line bante hain (bill par sahi daam)
 * Lautata hai { lines, issues: [{ index, code, params }] }. Line ka index = cart ki line.
 */
const priceLines = (items, rows, stock) => {
  const byId = new Map(rows.map((r) => [r.variantId, r]));
  const today = todayInIndia();
  const lines = [];
  const issues = [];
  // Ek pack ki kai cart lines ho sakti hain (alag batch): pehle chune hue batch, phir FEFO baaki maal se
  const left = new Map([...stock].map(([id, s]) => [id, { ...s, batches: s.batches.map((b) => ({ id: b.id, batchNumber: b.batchNumber, expiryDate: b.expiryDate, sellingPrice: b.sellingPrice, quantity: Number(b.quantity) })), free: s.state.sellable - s.reserved, unbatched: s.state.unbatched }]));
  const order = items.map((it, index) => ({ ...it, index })).sort((a, b) => Number(!a.batchId) - Number(!b.batchId) || a.index - b.index);

  for (const it of order) {
    const row = byId.get(it.variantId);
    const issue = (code, params) => issues.push({ index: it.index, code, params });
    if (!row?.sellable) {
      issue("PRODUCT_UNAVAILABLE");
      continue;
    }
    const s = left.get(it.variantId);
    const base = {
      index: it.index,
      productId: row.productId,
      variantId: row.variantId,
      productName: row.productName,
      variantName: packName(row),
      sku: row.sku,
      unit: row.unit,
      image: row.image,
      gstRate: row.gstRate,
      taxInclusive: row.taxInclusive,
    };
    let allocations;
    let short = 0;
    if (it.batchId) {
      const batch = s.batches.find((b) => b.id === it.batchId);
      if (batch && isExpired(batch, today)) issue("BATCH_EXPIRED", { batchNumber: batch.batchNumber });
      else if (!batch || batch.quantity < it.quantity) issue("STOCK_INSUFFICIENT", { available: Math.floor(batch?.quantity || 0) });
      else if (!s.allowNegative && s.free < it.quantity) issue("STOCK_INSUFFICIENT", { available: Math.max(0, Math.floor(s.free)) });
      allocations = [{ batchId: it.batchId, quantity: it.quantity }];
    } else {
      ({ allocations, short } = planRemoval({ batches: s.batches, unbatched: s.unbatched, quantity: it.quantity, today, whole: true }));
      if (!s.allowNegative && (short > 0 || s.free < it.quantity)) {
        const available = Math.max(0, Math.floor(Math.min(s.free, it.quantity - short)));
        if (available === 0 && s.state.expired > 0) issue("STOCK_EXPIRED");
        else issue("STOCK_INSUFFICIENT", { available });
      }
      if (short > 0) {
        const loose = allocations.find((a) => !a.batchId);
        if (loose) loose.quantity += short;
        else allocations.push({ batchId: null, quantity: short });
      }
    }
    s.free -= it.quantity;
    const groups = new Map(); // daam -> line
    for (const a of allocations) {
      const batch = a.batchId ? s.batches.find((b) => b.id === a.batchId) : null;
      if (batch) batch.quantity -= a.quantity;
      else s.unbatched -= a.quantity;
      const price = batch?.sellingPrice != null ? money(batch.sellingPrice) : row.price;
      if (!groups.has(price)) groups.set(price, { ...base, unitPrice: price, quantity: 0, allocations: [], batches: [] });
      const g = groups.get(price);
      g.quantity += a.quantity;
      g.allocations.push(a);
      if (batch) g.batches.push({ id: batch.id, batchNumber: batch.batchNumber, expiryDate: batch.expiryDate, quantity: a.quantity });
    }
    lines.push(...groups.values());
  }
  lines.sort((a, b) => a.index - b.index);
  return { lines, issues: issues.sort((a, b) => a.index - b.index) };
};

/** Counter par bill ka hisaab dikhao (kuch save nahi): har line ka batch, daam, kul, aur kya galat hai */
export const quote = async (actor, { shopId: raw, items, discount }) => {
  const shopId = await resolveActorShop(actor, raw);
  const ids = [...new Set(items.map((i) => i.variantId))];
  const [rows, stock] = await Promise.all([loadVariantRows(shopId, { variantIds: ids }), readStockForSale(shopId, ids)]);
  const { lines, issues } = priceLines(items, rows, stock);
  const gross = money(lines.reduce((s, l) => s + l.unitPrice * l.quantity, 0));
  if (discount > gross) issues.push({ index: null, code: "DISCOUNT_TOO_HIGH" });
  const { amounts, totals } = calcOrder(lines, { discount: Math.min(discount, gross) });
  return {
    shopId,
    lines: lines.map(({ allocations, ...l }, i) => ({ ...l, lineTotal: amounts[i].lineTotal, discount: amounts[i].discount })), // eslint-disable-line no-unused-vars
    totals,
    issues,
    ready: lines.length > 0 && issues.length === 0,
  };
};

/** Counter ke tareeke (shop ki payment settings) + khate */
export const getConfig = async (actor, { shopId: raw }) => {
  const shopId = await resolveActorShop(actor, raw);
  const [options, accounts] = await Promise.all([checkoutOptionsForShop(shopId), listActiveAccounts(shopId)]);
  return { shopId, methods: options.counterMethods, online: options.online.enabled, upi: options.upi, accounts };
};

// ---------- bill ----------
const resolveCustomer = async (shopId, { khataAccountId, name, phone, village }, transaction) => {
  const account = khataAccountId
    ? await KhataAccount.findOne({ where: { id: khataAccountId, shopId }, transaction })
    : phone
      ? await KhataAccount.findOne({ where: { shopId, phone }, transaction })
      : null;
  if (khataAccountId && !account) throw fieldError(400, "KHATA_INVALID", "customer.khataAccountId");
  if (!account) return { name: name || WALK_IN_NAME, phone, village };
  return {
    khataAccountId: account.id,
    customerId: account.customerId,
    name: khataAccountId ? account.name : name || account.name,
    phone: account.phone || phone,
    village: account.village || village,
    address: account.address,
    khataStatus: account.status,
  };
};

const result = async (actor, orderId, duplicate) => {
  const [order, invoice] = await Promise.all([getOrder(actor, orderId), Invoice.findOne({ where: { orderId }, attributes: ["id", "invoiceNumber"] })]);
  return { order, invoice: invoice ? { id: invoice.id, invoiceNumber: invoice.invoiceNumber } : null, duplicate };
};

/**
 * Bill banao - EK transaction: requestId LOCK -> stock LOCK -> batch + daam -> order + stock (-) -> payments -> invoice.
 * Kahin bhi galti = kuch nahi hua (na bill, na stock, na udhaar).
 *   wahi requestId dobara (double click / net gaya)  -> wahi bill, stock dobara nahi
 *   do counter ek saath aakhri maal bechein          -> stock row LOCK: doosre ko STOCK_INSUFFICIENT
 *   daam / batch beech mein badla (expectedTotal)    -> PRICE_CHANGED (cashier naya hisaab dekhe)
 *   online -> bill PENDING (maal ghata); gateway se paisa aate hi poora (onPaymentCompleted)
 */
export const createSale = async (actor, data) => {
  const shopId = await resolveActorShop(actor, data.shopId);
  const { orderId, duplicate } = await sequelize.transaction(async (transaction) => {
    await sequelize.query("SELECT pg_advisory_xact_lock(hashtext(:key))", { replacements: { key: `pos:${shopId}:${data.requestId}` }, transaction });
    const existing = await Order.findOne({ where: { shopId, channel: "pos", requestId: data.requestId }, attributes: ["id"], transaction });
    if (existing) return { orderId: existing.id, duplicate: true };

    const shop = await Shop.findOne({ where: { id: shopId, status: "active" }, transaction });
    if (!shop) throw new AppError("Shop not found", 404, { code: "SHOP_NOT_FOUND" });
    if (data.online) await assertCheckoutMethod(shopId, "online", transaction);

    const ids = data.items.map((i) => i.variantId);
    const stock = await lockStockForSale(shopId, ids, { transaction });
    const { lines, issues } = priceLines(data.items, await loadVariantRows(shopId, { variantIds: ids }, transaction), stock);
    if (issues.length) {
      const [first] = issues;
      const err = new AppError("Some items cannot be sold", 409, { code: first.code, params: first.params });
      err.details = Object.fromEntries(issues.map((x) => [`items.${x.index}`, x.code]));
      throw err;
    }
    const gross = money(lines.reduce((s, l) => s + l.unitPrice * l.quantity, 0));
    if (data.discount > gross) throw fieldError(400, "DISCOUNT_TOO_HIGH", "discount");

    const total = calcOrder(lines, { discount: data.discount }).totals.grandTotal;
    if (Math.abs(total - data.expectedTotal) > 0.001) throw new AppError("Price changed, please check the bill", 409, { code: "PRICE_CHANGED", params: { total } });
    const paying = money(data.payments.reduce((s, p) => s + p.amount, 0));
    if (!data.online && Math.abs(paying - total) > 0.001) throw fieldError(400, "PAYMENT_TOTAL_MISMATCH", "payments", { total, paying }); // baaki rakam = UDHAAR

    const customer = await resolveCustomer(shopId, data.customer, transaction);
    if (data.payments.some((p) => p.method === "UDHAAR")) {
      if (!isFeatureEnabled("khata", shopId)) throw fieldError(409, "PAYMENT_METHOD_DISABLED", "payments");
      if (customer.khataStatus && customer.khataStatus !== "active") throw fieldError(409, "KHATA_INACTIVE", "customer.khataAccountId");
      if (!customer.khataAccountId && !customer.phone) throw fieldError(400, "PHONE_REQUIRED", "customer.phone");
    }
    const order = await createCounterOrder(
      actor,
      { shop, requestId: data.requestId, lines: lines.map(({ index, batches, ...l }) => l), discount: data.discount, customer, paymentMethod: data.online ? "online" : "cod", note: data.note }, // eslint-disable-line no-unused-vars
      { transaction }
    );
    for (const [i, p] of data.payments.entries()) {
      try {
        await recordPayment(actor, { ...p, orderId: order.id, requestId: `${data.requestId}-p${i}` }, { transaction });
      } catch (err) {
        if (err.details) err.details = Object.fromEntries(Object.entries(err.details).map(([k, v]) => [`payments.${i}.${k}`, v]));
        throw err;
      }
    }
    if (total === 0) await completeCounterOrder(order.id, actor, { transaction }); // poori chhoot: koi payment nahi
    return { orderId: order.id, duplicate: false };
  });
  return result(actor, orderId, duplicate);
};

export const getSale = async (actor, orderId) => result(actor, orderId, false);
