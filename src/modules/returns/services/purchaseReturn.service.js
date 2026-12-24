import { Op } from "sequelize";
import sequelize from "../../../config/db.js";
import AppError from "../../../core/AppError.js";
import { PurchaseReturn, PurchaseReturnItem } from "../models/index.js";
import { PurchaseOrder, PurchaseOrderItem, PurchaseReceipt, PurchaseReceiptItem, applyPurchaseReturn } from "../../purchases/index.js";
import { Supplier, recordSupplierTransaction } from "../../suppliers/index.js";
import { Product, ProductVariant } from "../../products/index.js";
import { applyStockMovement, lockStockForSale, readStockForSale, isExpired } from "../../inventory/index.js";
import { Shop } from "../../shops/index.js";
import { User } from "../../authentication/index.js";
import { todayInIndia } from "../../invoices/services/invoiceMath.js";
import { notFound, fieldError, escapeLike, shopWhere, dateRange, pagination, nextNumber, assertEnabled, loadSettings } from "./common.js";
import { money, qty, shareOf } from "./returnMath.js";

// Supplier ko maal wapas. Ek transaction (PO row LOCK):
//   stock (-) usi batch se + supplier khata (type "return") + PO ka baaki + wapsi ka record.
// Seema: maal aane ki entry (line + batch) ki maatra - pehle ki wapsi, aur batch mein abhi jitna pada hai.

const RETURNABLE = ["PARTIALLY_RECEIVED", "RECEIVED"];
const purchaseNotFound = () => new AppError("Purchase order not found", 404, { code: "PURCHASE_NOT_FOUND" });
const packName = (variant, product) => variant.name || `${Number(variant.packSize)} ${product.unit}`;

/** Is batch (null = bina batch ka) se abhi kitna wapas ja sakta hai. Orders ke liye rakha maal nahi chhoote. */
const availableIn = (stock, batchId, today) => {
  const free = qty(stock.state.sellable - stock.reserved);
  if (batchId === null) return Math.max(0, Math.min(stock.state.unbatched, free));
  const batch = stock.batches.find((b) => b.id === batchId);
  if (!batch) return 0;
  return Math.max(0, isExpired(batch, today) ? qty(batch.quantity) : Math.min(qty(batch.quantity), free)); // expired maal order ke liye rakha nahi hota
};

/** PO ki aayi hui entries + pehle ki wapsi */
const loadReceived = async (purchaseOrderId, transaction) => {
  const receipts = await PurchaseReceipt.findAll({ where: { purchaseOrderId }, attributes: ["id", "receivedDate", "supplierInvoiceNo"], transaction });
  const [receiptItems, lines] = await Promise.all([
    PurchaseReceiptItem.findAll({ where: { receiptId: receipts.map((r) => r.id) }, order: [["id", "ASC"]], transaction }),
    PurchaseOrderItem.findAll({
      where: { purchaseOrderId },
      include: [{ model: Product, as: "product", attributes: ["id", "name", "unit"] }, { model: ProductVariant, as: "variant", attributes: ["id", "name", "packSize", "sku"] }],
      transaction,
    }),
  ]);
  const returned = await PurchaseReturnItem.findAll({ where: { purchaseOrderItemId: lines.map((l) => l.id) }, transaction });
  return { receipts, receiptItems, lines, returned };
};
const sumOf = (rows, field) => rows.reduce((s, r) => s + Number(r[field]), 0);
const returnedOf = (returned, receiptItemId) => qty(sumOf(returned.filter((r) => r.receiptItemId === receiptItemId), "quantity"));

// ---------- kharid chunna ----------
export const listSources = async (actor, { search, shopId, page = 1, limit = 20 }) => {
  const where = { ...shopWhere(actor, shopId), status: RETURNABLE };
  if (search) {
    const like = { [Op.iLike]: `%${escapeLike(search)}%` };
    where[Op.or] = [{ poNumber: like }, { supplierInvoiceNo: like }, { "$supplier.name$": like }];
  }
  const { rows, count } = await PurchaseOrder.findAndCountAll({
    where,
    include: [{ model: Supplier, as: "supplier", attributes: ["id", "name"] }, { model: Shop, as: "shop", attributes: ["id", "name"] }],
    order: [["purchaseDate", "DESC"], ["id", "DESC"]],
    limit,
    offset: (page - 1) * limit,
  });
  return {
    sources: rows.map((po) => ({ id: po.id, number: po.poNumber, date: po.purchaseDate, party: po.supplier.name, billNo: po.supplierInvoiceNo, shop: { id: po.shop.id, name: po.shop.name }, total: money(po.receivedValue), returned: money(po.returnedValue) })),
    pagination: pagination(page, limit, count),
  };
};

/** Form ke liye: har aayi entry (line + batch), kitna wapas ja sakta hai */
export const getSource = async (actor, purchaseId) => {
  const po = await PurchaseOrder.findOne({ where: { ...shopWhere(actor), id: purchaseId }, include: [{ model: Supplier, as: "supplier", attributes: ["id", "name", "phone"] }, { model: Shop, as: "shop", attributes: ["id", "name"] }] });
  if (!po) throw purchaseNotFound();
  const { receipts, receiptItems, lines, returned } = await loadReceived(po.id);
  const stock = await readStockForSale(po.shopId, [...new Set(lines.map((l) => l.variantId))]);
  const today = todayInIndia();
  return {
    purchase: {
      id: po.id,
      number: po.poNumber,
      date: po.purchaseDate,
      status: po.status,
      billNo: po.supplierInvoiceNo,
      supplier: po.supplier,
      shop: po.shop,
      totals: { received: money(po.receivedValue), returned: money(po.returnedValue), paid: money(po.amountPaid) },
    },
    allowed: RETURNABLE.includes(po.status),
    enabled: (await loadSettings(po.shopId)).purchaseEnabled,
    items: receiptItems.map((ri) => {
      const line = lines.find((l) => l.id === ri.purchaseOrderItemId);
      const receipt = receipts.find((r) => r.id === ri.receiptId);
      const s = stock.get(ri.variantId);
      const already = returnedOf(returned, ri.id);
      const lineReturned = returned.filter((r) => r.purchaseOrderItemId === line.id);
      // Batch darj hai -> wahi. Nahi hai -> abhi maal jis batch mein / bina batch pada hai, shop chune
      const choices = ri.batchId
        ? [{ batchId: ri.batchId, batchNumber: ri.batchNumber, expiryDate: s.batches.find((b) => b.id === ri.batchId)?.expiryDate ?? ri.expiryDate, available: availableIn(s, ri.batchId, today) }]
        : [
            { batchId: null, batchNumber: null, expiryDate: null, available: availableIn(s, null, today) },
            ...s.batches.map((b) => ({ batchId: b.id, batchNumber: b.batchNumber, expiryDate: b.expiryDate, available: availableIn(s, b.id, today) })),
          ].filter((c, i) => i === 0 || c.available > 0);
      return {
        receiptItemId: ri.id,
        productName: line.product.name,
        variantName: packName(line.variant, line.product),
        sku: line.variant.sku,
        receivedDate: receipt.receivedDate,
        billNo: receipt.supplierInvoiceNo,
        received: qty(ri.quantity),
        returned: already,
        remaining: qty(Number(ri.quantity) - already),
        batches: choices,
        // Rakam ka andaaza (form): poori line, maatra, pehle ki wapsi
        line: { id: line.id, quantity: qty(line.quantity), total: money(line.lineTotal), returnedQuantity: qty(sumOf(lineReturned, "quantity")), returnedAmount: money(sumOf(lineReturned, "totalAmount")) },
      };
    }),
  };
};

// ---------- wapsi ----------
export const createPurchaseReturn = async (actor, data) => {
  const result = await sequelize.transaction(async (transaction) => {
    const po = await PurchaseOrder.findOne({ where: { ...shopWhere(actor), id: data.purchaseId }, lock: transaction.LOCK.UPDATE, transaction });
    if (!po) throw purchaseNotFound();
    const same = await PurchaseReturn.findOne({ where: { shopId: po.shopId, requestId: data.requestId }, attributes: ["id"], transaction });
    if (same) return { id: same.id, duplicate: true };
    await assertEnabled(po.shopId, "purchase", transaction);
    if (!RETURNABLE.includes(po.status)) throw new AppError("Only received purchases can be returned", 409, { code: "PURCHASE_NOT_RETURNABLE", params: { status: po.status } });

    const { receiptItems, lines, returned } = await loadReceived(po.id, transaction);
    const picked = data.items.map((it, i) => {
      const receiptItem = receiptItems.find((r) => r.id === it.receiptItemId);
      if (!receiptItem) throw fieldError(400, "RETURN_ITEM_INVALID", `items.${i}.receiptItemId`);
      if (receiptItem.batchId && it.batchId && it.batchId !== receiptItem.batchId) throw fieldError(400, "BATCH_NOT_FOUND", `items.${i}.batchId`);
      return { ...it, receiptItem, line: lines.find((l) => l.id === receiptItem.purchaseOrderItemId), batchId: receiptItem.batchId || it.batchId || null };
    });
    await lockStockForSale(po.shopId, picked.map((p) => p.line.variantId), { transaction }); // id ke kram mein (deadlock nahi)

    const { id, number } = await nextNumber("purchase_returns", "PR", transaction);
    const today = todayInIndia();
    const history = returned.map((r) => ({ receiptItemId: r.receiptItemId, purchaseOrderItemId: r.purchaseOrderItemId, quantity: Number(r.quantity), totalAmount: Number(r.totalAmount), gstAmount: Number(r.gstAmount) }));
    const rows = [];
    for (const [i, p] of picked.entries()) {
      const { line, receiptItem } = p;
      const remaining = qty(Number(receiptItem.quantity) - returnedOf(history, receiptItem.id));
      if (p.quantity > remaining) throw fieldError(409, "RETURN_TOO_MUCH", `items.${i}.quantity`, { remaining });
      const stock = (await lockStockForSale(po.shopId, [line.variantId], { transaction })).get(line.variantId);
      const available = availableIn(stock, p.batchId, today);
      if (p.quantity > available) throw fieldError(409, "STOCK_INSUFFICIENT", `items.${i}.quantity`, { available });

      const before = history.filter((h) => h.purchaseOrderItemId === line.id);
      const share = (field, amount) => shareOf(amount, line.quantity, sumOf(before, "quantity"), sumOf(before, field), p.quantity);
      const totalAmount = share("totalAmount", line.lineTotal);
      const gstAmount = Math.min(totalAmount, share("gstAmount", line.gstAmount));
      const { batches } = await applyStockMovement(
        {
          shopId: po.shopId,
          variantId: line.variantId,
          type: "remove",
          reason: "supplier_return",
          quantity: p.quantity,
          allocations: [{ batchId: p.batchId, quantity: p.quantity }],
          movementDate: today,
          note: `${number} · ${po.poNumber}`,
          referenceType: "purchase_return",
          referenceId: id,
          userId: actor.id,
        },
        { transaction }
      );
      const row = {
        purchaseReturnId: id,
        receiptItemId: receiptItem.id,
        purchaseOrderItemId: line.id,
        variantId: line.variantId,
        batchId: p.batchId,
        batchNumber: batches[0].batchNumber,
        expiryDate: batches[0].expiryDate,
        productName: line.product.name,
        variantName: packName(line.variant, line.product),
        quantity: p.quantity,
        reason: p.reason,
        gstRate: line.gstRate,
        gstAmount,
        taxableAmount: money(totalAmount - gstAmount),
        totalAmount,
      };
      rows.push(row);
      history.push(row);
    }

    const total = money(sumOf(rows, "totalAmount"));
    const gstTotal = money(sumOf(rows, "gstAmount"));
    await PurchaseReturn.create(
      { id, number, shopId: po.shopId, purchaseOrderId: po.id, supplierId: po.supplierId, returnDate: today, taxableTotal: money(total - gstTotal), gstTotal, totalAmount: total, note: data.note, requestId: data.requestId, createdBy: actor.id },
      { transaction }
    );
    await PurchaseReturnItem.bulkCreate(rows, { transaction });
    if (total > 0) {
      await recordSupplierTransaction(
        { supplierId: po.supplierId, type: "return", amount: total, entryDate: today, referenceType: "purchase_return", referenceId: id, referenceNo: number, note: po.poNumber, createdBy: actor.id },
        { transaction }
      );
      await applyPurchaseReturn(po, total, { transaction });
    }
    return { id, duplicate: false };
  });
  return { return: await getPurchaseReturn(actor, result.id), duplicate: result.duplicate };
};

// ---------- itihaas ----------
const include = [
  { model: PurchaseOrder, as: "purchase", attributes: ["id", "poNumber", "purchaseDate", "supplierInvoiceNo"] },
  { model: Supplier, as: "supplier", attributes: ["id", "name", "phone", "address", "city", "gstNumber"] },
  { model: Shop, as: "shop" },
  { model: User, as: "creator", attributes: ["id", "name", "email"] },
];

const serialize = (r) => ({
  id: r.id,
  number: r.number,
  returnDate: r.returnDate,
  shop: { id: r.shop.id, name: r.shop.name },
  purchase: { id: r.purchase.id, number: r.purchase.poNumber, date: r.purchase.purchaseDate, billNo: r.purchase.supplierInvoiceNo },
  supplier: { id: r.supplier.id, name: r.supplier.name, phone: r.supplier.phone },
  taxableTotal: money(r.taxableTotal),
  gstTotal: money(r.gstTotal),
  totalAmount: money(r.totalAmount),
  note: r.note,
  createdBy: r.creator ? { id: r.creator.id, name: r.creator.name || r.creator.email } : null,
  createdAt: r.createdAt,
  ...(r.items
    ? {
        items: [...r.items]
          .sort((a, b) => a.id - b.id)
          .map((i) => ({ id: i.id, productName: i.productName, variantName: i.variantName, batchNumber: i.batchNumber, expiryDate: i.expiryDate, quantity: qty(i.quantity), reason: i.reason, gstRate: Number(i.gstRate), gstAmount: money(i.gstAmount), taxableAmount: money(i.taxableAmount), totalAmount: money(i.totalAmount) })),
      }
    : {}),
});

const findReturn = async (actor, id) => {
  const row = await PurchaseReturn.findOne({ where: { ...shopWhere(actor), id }, include: [...include, { model: PurchaseReturnItem, as: "items" }] });
  if (!row) throw notFound();
  return row;
};
export const getPurchaseReturn = async (actor, id) => serialize(await findReturn(actor, id));

/** Receipt (PDF) ke liye: wapsi + shop / supplier ka poora pata */
export const purchaseReceiptData = async (actor, id) => {
  const row = await findReturn(actor, id);
  return { record: serialize(row), shop: row.shop, supplier: row.supplier };
};

export const listPurchaseReturns = async (actor, { search, purchaseId, shopId, from, to, page = 1, limit = 20 }) => {
  const where = { ...shopWhere(actor, shopId), ...dateRange(from, to), ...(purchaseId ? { purchaseOrderId: purchaseId } : {}) };
  if (search) {
    const like = { [Op.iLike]: `%${escapeLike(search)}%` };
    where[Op.or] = [{ number: like }, { "$purchase.po_number$": like }, { "$supplier.name$": like }];
  }
  const [{ rows, count }, total] = await Promise.all([
    PurchaseReturn.findAndCountAll({ where, include, order: [["id", "DESC"]], limit, offset: (page - 1) * limit, subQuery: false }),
    PurchaseReturn.findOne({ where, include: include.slice(0, 2).map((x) => ({ ...x, attributes: [] })), attributes: [[sequelize.fn("COALESCE", sequelize.fn("SUM", sequelize.col("PurchaseReturn.total_amount")), 0), "amount"]], raw: true }),
  ]);
  return { returns: rows.map(serialize), summary: { count, amount: money(total.amount) }, pagination: pagination(page, limit, count) };
};
