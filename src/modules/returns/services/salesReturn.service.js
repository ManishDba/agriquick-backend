import { Op } from "sequelize";
import sequelize from "../../../config/db.js";
import AppError from "../../../core/AppError.js";
import { isFeatureEnabled } from "../../../config/features.js";
import { SalesReturn, SalesReturnItem } from "../models/index.js";
import { Order, OrderItem } from "../../orders/index.js";
import { Invoice } from "../../invoices/index.js";
import { Payment, returnSettlement, createReturnRefunds, sendReturnRefunds, confirmReturnRefunds, syncReturnRefunds, refreshOrderPayment, listActiveAccounts } from "../../payments/index.js";
import { canCreditOrder } from "../../khata/index.js";
import { StockBatch, applyStockMovement } from "../../inventory/index.js";
import { Shop } from "../../shops/index.js";
import { User } from "../../authentication/index.js";
import { todayInIndia, splitGst } from "../../invoices/services/invoiceMath.js";
import { notFound, fieldError, escapeLike, shopWhere, dateRange, pagination, nextNumber, assertEnabled, loadSettings } from "./common.js";
import { money, qty, shareOf, soldParts, stockResult, refundStatusOf } from "./returnMath.js";

// Grahak se maal wapas (asli invoice). Ek transaction (order row LOCK):
//   wapsi ka record + sirf bikne layak, bina expire maal usi batch mein (+) + order ka baaki + refund / khata.
// Refund alag chalta hai: PENDING -> SUCCESS sirf shop ke confirm / gateway ke jawab par (payments module).
// Bill (invoice) nahi badalta; delivery charge wapas nahi hota.

const invoiceNotFound = () => new AppError("Invoice not found", 404, { code: "INVOICE_NOT_FOUND" });
const sumOf = (rows, field) => rows.reduce((s, r) => s + Number(r[field]), 0);
const RETURNABLE = ["DELIVERED"];

const loadLines = async (orderId, transaction) => {
  const items = await OrderItem.findAll({ where: { orderId }, order: [["id", "ASC"]], transaction });
  const returned = await SalesReturnItem.findAll({ where: { orderItemId: items.map((i) => i.id) }, transaction });
  const parts = items.flatMap((item) => soldParts(item.quantity, item.batches).map((p) => ({ ...p, item })));
  return { items, returned, parts };
};
const returnedPart = (returned, part) => qty(sumOf(returned.filter((r) => r.orderItemId === part.item.id && (r.batchId ?? null) === part.batchId), "quantity"));

/** Batch ki abhi ki expiry (shop ne baad mein theek ki ho sakti hai), warna bill wali */
const loadBatches = async (shopId, parts, transaction) => {
  const rows = await StockBatch.findAll({ where: { shopId, id: parts.map((p) => p.batchId).filter(Boolean) }, transaction });
  return new Map(rows.map((b) => [b.id, b]));
};

const canUseKhata = (order) => isFeatureEnabled("khata", order.shopId) && canCreditOrder(order);

// ---------- invoice chunna ----------
export const listSources = async (actor, { search, shopId, page = 1, limit = 20 }) => {
  const where = { ...shopWhere(actor, shopId), status: "ISSUED" };
  if (search) {
    const like = { [Op.iLike]: `%${escapeLike(search)}%` };
    where[Op.or] = [{ invoiceNumber: like }, { orderNumber: like }, { "$order.contact_name$": like }, { "$order.contact_phone$": like }];
  }
  const { rows, count } = await Invoice.findAndCountAll({
    where,
    include: [{ model: Order, as: "order", where: { status: RETURNABLE }, attributes: ["id", "contactName", "contactPhone", "returnTotal"] }, { model: Shop, as: "shop", attributes: ["id", "name"] }],
    order: [["invoiceDate", "DESC"], ["id", "DESC"]],
    limit,
    offset: (page - 1) * limit,
    subQuery: false,
  });
  return {
    sources: rows.map((inv) => ({ id: inv.id, number: inv.invoiceNumber, date: inv.invoiceDate, party: inv.order.contactName, phone: inv.order.contactPhone || null, orderNumber: inv.orderNumber, shop: { id: inv.shop.id, name: inv.shop.name }, total: money(inv.grandTotal), returned: money(inv.order.returnTotal) })),
    pagination: pagination(page, limit, count),
  };
};

/** Form ke liye: invoice ki har line + batch, kitna wapas ho sakta hai, paisa kaise lautega */
export const getSource = async (actor, { invoiceId, orderId }) => {
  const invoice = await Invoice.findOne({ where: { ...shopWhere(actor), ...(invoiceId ? { id: invoiceId } : { orderId }) }, include: [{ model: Shop, as: "shop", attributes: ["id", "name"] }] });
  if (!invoice) throw invoiceNotFound();
  const order = await Order.findByPk(invoice.orderId);
  const { returned, parts } = await loadLines(order.id);
  const batches = await loadBatches(order.shopId, parts);
  const today = todayInIndia();
  // Poora order wapas ho to kitna lautega -> udhaar / online ki seema (form ka andaaza; pakka hisaab banate waqt)
  const full = await returnSettlement(order, Number(order.grandTotal));
  return {
    invoice: { id: invoice.id, number: invoice.invoiceNumber, date: invoice.invoiceDate, status: invoice.status, shop: invoice.shop },
    order: { id: order.id, number: order.orderNumber, status: order.status, channel: order.channel, contactName: order.contactName, contactPhone: order.contactPhone || null },
    allowed: invoice.status === "ISSUED" && RETURNABLE.includes(order.status),
    enabled: (await loadSettings(order.shopId)).salesEnabled,
    totals: { grandTotal: money(order.grandTotal), returnTotal: money(order.returnTotal), amountPaid: money(order.amountPaid), refundable: full.refund, udhaar: full.khata, online: full.online },
    canUseKhata: canUseKhata(order),
    accounts: await listActiveAccounts(order.shopId),
    items: parts.map((part) => {
      const { item } = part;
      const already = returnedPart(returned, part);
      const lineReturned = returned.filter((r) => r.orderItemId === item.id);
      const expiryDate = batches.get(part.batchId)?.expiryDate ?? part.expiryDate;
      return {
        orderItemId: item.id,
        batchId: part.batchId,
        batchNumber: part.batchNumber,
        expiryDate,
        expired: Boolean(expiryDate) && expiryDate < today,
        productName: item.productName,
        variantName: item.variantName,
        sku: item.sku,
        image: item.image,
        sold: part.quantity,
        returned: already,
        remaining: qty(part.quantity - already),
        line: { id: item.id, quantity: item.quantity, total: money(item.lineTotal), returnedQuantity: qty(sumOf(lineReturned, "quantity")), returnedAmount: money(sumOf(lineReturned, "totalAmount")) },
      };
    }),
  };
};

// ---------- wapsi ----------
export const createSalesReturn = async (actor, data) => {
  const result = await sequelize.transaction(async (transaction) => {
    const found = await Invoice.findOne({ where: { ...shopWhere(actor), id: data.invoiceId }, attributes: ["id", "orderId"], transaction });
    if (!found) throw invoiceNotFound();
    const order = await Order.findByPk(found.orderId, { lock: transaction.LOCK.UPDATE, transaction });
    const same = await SalesReturn.findOne({ where: { shopId: order.shopId, requestId: data.requestId }, attributes: ["id"], transaction });
    if (same) return { id: same.id, duplicate: true, toGateway: [] };
    await assertEnabled(order.shopId, "sales", transaction);
    const invoice = await Invoice.findByPk(found.id, { transaction });
    if (invoice.status !== "ISSUED" || !RETURNABLE.includes(order.status)) throw new AppError("Only delivered orders can be returned", 409, { code: "ORDER_NOT_RETURNABLE", params: { status: order.status } });

    const { returned, parts } = await loadLines(order.id, transaction);
    const batches = await loadBatches(order.shopId, parts, transaction);
    const today = todayInIndia();
    const history = returned.map((r) => ({ orderItemId: r.orderItemId, batchId: r.batchId ?? null, quantity: Number(r.quantity), totalAmount: Number(r.totalAmount), gstAmount: Number(r.gstAmount) }));
    const { id, number } = await nextNumber("sales_returns", "SR", transaction);

    const rows = data.items.map((it, i) => {
      const part = parts.find((p) => p.item.id === it.orderItemId && p.batchId === it.batchId);
      if (!part) throw fieldError(400, "RETURN_ITEM_INVALID", `items.${i}.orderItemId`);
      const remaining = qty(part.quantity - returnedPart(history, part));
      if (it.quantity > remaining) throw fieldError(409, "RETURN_TOO_MUCH", `items.${i}.quantity`, { remaining });
      if (!Number.isInteger(it.quantity) && it.quantity !== remaining) throw fieldError(400, "QUANTITY_WHOLE", `items.${i}.quantity`);
      const { item } = part;
      const before = history.filter((h) => h.orderItemId === item.id);
      const share = (field, amount) => shareOf(amount, item.quantity, sumOf(before, "quantity"), sumOf(before, field), it.quantity);
      const totalAmount = share("totalAmount", item.lineTotal);
      const gstAmount = Math.min(totalAmount, share("gstAmount", item.gstAmount));
      const expiryDate = batches.get(part.batchId)?.expiryDate ?? part.expiryDate;
      const row = {
        salesReturnId: id,
        orderItemId: item.id,
        variantId: item.variantId,
        batchId: part.batchId,
        batchNumber: part.batchNumber,
        expiryDate,
        productName: item.productName,
        variantName: item.variantName,
        quantity: it.quantity,
        reason: it.reason,
        condition: it.condition,
        stockResult: stockResult({ condition: it.condition, expiryDate, variantId: item.variantId }, today),
        gstRate: item.gstRate,
        gstAmount,
        taxableAmount: money(totalAmount - gstAmount),
        totalAmount,
      };
      history.push(row);
      return row;
    });

    const total = money(sumOf(rows, "totalAmount"));
    const gstTotal = money(sumOf(rows, "gstAmount"));
    const returnTotal = money(Number(order.returnTotal) + total);
    const settle = await returnSettlement(order, returnTotal, transaction);
    // Pehle ke FAILED refund ka paisa is wapsi mein na mile (wo apni wapsi se dobara diya jata hai)
    const refund = Math.min(settle.refund, total);
    const khata = Math.min(settle.khata, refund);
    const cash = money(refund - khata);
    // Form ne jo rakam dikhayi wahi ho (beech mein payment / doosri wapsi hui ho to dobara dekho)
    if (Math.abs(total - data.expectedTotal) > 0.009 || Math.abs(refund - data.expectedRefund) > 0.009) throw new AppError("The amounts have changed", 409, { code: "RETURN_CHANGED", params: { total, refund } });
    if (cash > 0) {
      if (!data.settlement) throw fieldError(400, "SETTLEMENT_REQUIRED", "settlement");
      if (data.settlement === "khata" && !canUseKhata(order)) throw fieldError(409, "KHATA_CUSTOMER_REQUIRED", "settlement");
      if (data.settlement === "refund" && !data.method) throw fieldError(400, "PAYMENT_METHOD_INVALID", "method");
    }

    const salesReturn = await SalesReturn.create(
      {
        id,
        number,
        shopId: order.shopId,
        orderId: order.id,
        invoiceId: invoice.id,
        returnDate: today,
        taxableTotal: money(total - gstTotal),
        gstTotal,
        totalAmount: total,
        dueAdjusted: money(total - refund),
        refundAmount: refund,
        settlement: cash > 0 ? data.settlement : khata > 0 ? "khata" : null,
        note: data.note,
        requestId: data.requestId,
        createdBy: actor.id,
      },
      { transaction }
    );
    await SalesReturnItem.bulkCreate(rows, { transaction });

    // Stock: pack id ke kram mein (deadlock nahi). Batch ki row na ho to usi number / expiry se dobara.
    for (const row of rows.filter((r) => r.stockResult === "RESTOCKED").sort((a, b) => a.variantId - b.variantId)) {
      const known = row.batchId && batches.has(row.batchId);
      await applyStockMovement(
        {
          shopId: order.shopId,
          variantId: row.variantId,
          type: "add",
          reason: "customer_return",
          quantity: row.quantity,
          batchId: known ? row.batchId : undefined,
          batch: !known && row.batchNumber ? { batchNumber: row.batchNumber, expiryDate: row.expiryDate } : undefined,
          movementDate: today,
          note: `${number} · ${order.orderNumber}`,
          referenceType: "sales_return",
          referenceId: id,
          userId: actor.id,
        },
        { transaction }
      );
    }

    await order.update({ returnTotal }, { transaction });
    let toGateway = [];
    if (refund > 0) toGateway = await createReturnRefunds(actor, { order, salesReturn, khata, money: cash, settlement: data.settlement, method: data.method, accountId: data.accountId }, { transaction });
    else await refreshOrderPayment(order.id, transaction);
    return { id, duplicate: false, toGateway };
  });
  if (result.toGateway.length) await sendReturnRefunds(result.toGateway);
  return { return: await getSalesReturn(actor, result.id), duplicate: result.duplicate };
};

// ---------- refund (alag se) ----------
const lockReturn = async (actor, id, transaction) => {
  const salesReturn = await SalesReturn.findOne({ where: { ...shopWhere(actor), id }, transaction });
  if (!salesReturn) throw notFound();
  const order = await Order.findByPk(salesReturn.orderId, { lock: transaction.LOCK.UPDATE, transaction });
  return { salesReturn, order };
};

/** Shop ne paisa sach mein de diya (SUCCESS) ya nahi diya (FAILED). Online refund yahan se kabhi pakka nahi hota */
export const confirmRefund = async (actor, id, data) => {
  await sequelize.transaction(async (transaction) => {
    const { order } = await lockReturn(actor, id, transaction);
    await confirmReturnRefunds(actor, { order, salesReturnId: id, ...data }, { transaction });
  });
  return getSalesReturn(actor, id);
};

/** FAILED refund dobara (chahe doosre tareeke / khate mein). Jitna abhi pakka ya chalu nahi, utna hi. */
export const retryRefund = async (actor, id, { settlement, method, accountId }) => {
  const toGateway = await sequelize.transaction(async (transaction) => {
    const { salesReturn, order } = await lockReturn(actor, id, transaction);
    const active = (await Payment.sum("amount", { where: { salesReturnId: id, status: { [Op.ne]: "FAILED" } }, transaction })) || 0;
    const left = money(Number(salesReturn.refundAmount) - active);
    if (left <= 0) throw new AppError("There is nothing left to refund", 409, { code: "REFUND_NOT_NEEDED" });
    if (settlement === "khata" && !canUseKhata(order)) throw fieldError(409, "KHATA_CUSTOMER_REQUIRED", "settlement");
    await salesReturn.update({ settlement }, { transaction });
    return createReturnRefunds(actor, { order, salesReturn, money: left, settlement, method, accountId }, { transaction });
  });
  if (toGateway.length) await sendReturnRefunds(toGateway);
  return getSalesReturn(actor, id);
};

export const syncRefund = async (actor, id) => {
  await getSalesReturn(actor, id); // pahunch
  await syncReturnRefunds(id);
  return getSalesReturn(actor, id);
};

// ---------- itihaas ----------
const refundInclude = { model: Payment, as: "refunds", attributes: ["id", "number", "method", "amount", "status", "transactionId", "failureReason", "paymentDate", "completedAt", "refundOfId"], separate: true, order: [["id", "ASC"]] };
const include = [
  { model: Order, as: "order", attributes: ["id", "orderNumber", "contactName", "contactPhone", "billingAddress", "channel", "khataAccountId", "customerId"] },
  { model: Invoice, as: "invoice", attributes: ["id", "invoiceNumber", "invoiceDate", "supplyType"] },
  { model: Shop, as: "shop" },
  { model: User, as: "creator", attributes: ["id", "name", "email"] },
];

const serialize = (r) => {
  const refunds = r.refunds || [];
  const status = refundStatusOf(r.refundAmount, refunds);
  const pending = refunds.filter((p) => p.status === "PENDING");
  const sum = (match) => money(sumOf(refunds.filter(match), "amount"));
  return {
    id: r.id,
    number: r.number,
    returnDate: r.returnDate,
    shop: { id: r.shop.id, name: r.shop.name },
    invoice: { id: r.invoice.id, number: r.invoice.invoiceNumber, date: r.invoice.invoiceDate, supplyType: r.invoice.supplyType },
    order: { id: r.order.id, number: r.order.orderNumber, channel: r.order.channel },
    customer: { name: r.order.contactName, phone: r.order.contactPhone || null },
    taxableTotal: money(r.taxableTotal),
    gstTotal: money(r.gstTotal),
    tax: splitGst(r.gstTotal, r.invoice.supplyType),
    totalAmount: money(r.totalAmount),
    dueAdjusted: money(r.dueAdjusted),
    refundAmount: money(r.refundAmount),
    settlement: r.settlement,
    refundStatus: status,
    khataCredit: sum((p) => p.method === "UDHAAR" && p.status === "SUCCESS"),
    refunded: sum((p) => p.method !== "UDHAAR" && p.status === "SUCCESS"),
    refunds: refunds.map((p) => ({ id: p.id, number: p.number, method: p.method, amount: money(p.amount), status: p.status, transactionId: p.transactionId, failureReason: p.failureReason, paymentDate: p.paymentDate, completedAt: p.completedAt })),
    refundLeft: money(Math.max(0, Number(r.refundAmount) - sum((p) => p.status !== "FAILED"))), // fail hua: dobara dena baaki
    canUseKhata: canUseKhata(r.order),
    actions: { confirm: pending.some((p) => p.method !== "ONLINE"), sync: pending.some((p) => p.method === "ONLINE"), retry: money(Number(r.refundAmount) - sum((p) => p.status !== "FAILED")) > 0 },
    note: r.note,
    createdBy: r.creator ? { id: r.creator.id, name: r.creator.name || r.creator.email } : null,
    createdAt: r.createdAt,
    ...(r.items
      ? {
          items: [...r.items]
            .sort((a, b) => a.id - b.id)
            .map((i) => ({ id: i.id, productName: i.productName, variantName: i.variantName, batchNumber: i.batchNumber, expiryDate: i.expiryDate, quantity: qty(i.quantity), reason: i.reason, condition: i.condition, stockResult: i.stockResult, gstRate: Number(i.gstRate), gstAmount: money(i.gstAmount), taxableAmount: money(i.taxableAmount), totalAmount: money(i.totalAmount) })),
        }
      : {}),
  };
};

const findReturn = async (actor, id) => {
  const row = await SalesReturn.findOne({ where: { ...shopWhere(actor), id }, include: [...include, refundInclude, { model: SalesReturnItem, as: "items" }] });
  if (!row) throw notFound();
  return row;
};
export const getSalesReturn = async (actor, id) => {
  const row = await findReturn(actor, id);
  return { ...serialize(row), accounts: await listActiveAccounts(row.shopId) };
};
export const salesReceiptData = async (actor, id) => {
  const row = await findReturn(actor, id);
  return { record: serialize(row), shop: row.shop };
};

// List ka filter: wahi niyam jo refundStatusOf (records se, alag se save nahi)
const REFUNDS = (cond) => `(SELECT COALESCE(SUM(p.amount), 0) FROM payments p WHERE p.sales_return_id = "SalesReturn"."id" AND ${cond})`;
const STATUS_SQL = {
  NONE: `"SalesReturn"."refund_amount" <= 0`,
  PENDING: `"SalesReturn"."refund_amount" > 0 AND ${REFUNDS("p.status = 'PENDING'")} > 0`,
  SUCCESS: `"SalesReturn"."refund_amount" > 0 AND ${REFUNDS("p.status = 'PENDING'")} = 0 AND ${REFUNDS("p.status = 'SUCCESS'")} >= "SalesReturn"."refund_amount"`,
  FAILED: `"SalesReturn"."refund_amount" > 0 AND ${REFUNDS("p.status = 'PENDING'")} = 0 AND ${REFUNDS("p.status = 'SUCCESS'")} < "SalesReturn"."refund_amount"`,
};

export const listSalesReturns = async (actor, { search, orderId, refundStatus, shopId, from, to, page = 1, limit = 20 }) => {
  const where = { ...shopWhere(actor, shopId), ...dateRange(from, to), ...(orderId ? { orderId } : {}) };
  if (search) {
    const like = { [Op.iLike]: `%${escapeLike(search)}%` };
    where[Op.or] = [{ number: like }, { "$invoice.invoice_number$": like }, { "$order.order_number$": like }, { "$order.contact_name$": like }, { "$order.contact_phone$": like }];
  }
  if (refundStatus) where[Op.and] = [sequelize.literal(STATUS_SQL[refundStatus])];
  const [{ rows, count }, total] = await Promise.all([
    SalesReturn.findAndCountAll({ where, include: [...include, refundInclude], order: [["id", "DESC"]], limit, offset: (page - 1) * limit, subQuery: false }),
    SalesReturn.findOne({ where, include: include.slice(0, 2).map((x) => ({ ...x, attributes: [] })), attributes: [[sequelize.fn("COALESCE", sequelize.fn("SUM", sequelize.col("SalesReturn.total_amount")), 0), "amount"]], raw: true }),
  ]);
  return { returns: rows.map(serialize), summary: { count, amount: money(total.amount) }, pagination: pagination(page, limit, count) };
};
