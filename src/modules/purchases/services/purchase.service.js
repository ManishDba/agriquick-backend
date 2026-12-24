import { Op, QueryTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import { PurchaseOrder, PurchaseOrderItem, PurchaseReceipt, PurchaseReceiptItem, PurchasePayment } from "../models/index.js";
import { Shop, resolveActorShop } from "../../shops/index.js";
import { Supplier, recordSupplierTransaction } from "../../suppliers/index.js";
import { Product, ProductVariant } from "../../products/index.js";
import { applyStockMovement } from "../../inventory/index.js";
import { User, isPlatform, canAccessShop } from "../../authentication/index.js";
import AppError from "../../../core/AppError.js";
import { CAN } from "../config/purchase.options.js";

// Purchase order: DRAFT -> ORDERED -> PARTIALLY_RECEIVED -> RECEIVED (ya CANCELLED)
// Stock SIRF maal aane par badhta hai (receive), ek transaction mein:
//   stock (inventory.applyStockMovement) + supplier khata (recordSupplierTransaction) + receipt
// PO row lock hoti hai, isliye ek saath do baar receive karne se stock do baar nahi judta.

const money = (v) => Math.round(Number(v || 0) * 100) / 100;
const qty = (v) => Math.round(Number(v || 0) * 1000) / 1000;
const notFound = () => new AppError("Purchase order not found", 404, { code: "PURCHASE_NOT_FOUND" });
const escapeLike = (text) => text.replace(/[%_\\]/g, "\\$&");

/** Galti ek field (jaise items.2.quantity) par: form usi row mein dikhaye */
const fieldError = (status, code, path, params) => {
  const err = new AppError(code, status, { code, params });
  err.details = { [path]: code };
  return err;
};

const stateError = (code, status) => new AppError("Not allowed in this status", 409, { code, params: { status } });

// ---------- hisaab ----------
/** Ek line: maatra x daam - discount = taxable; + GST = kul */
export const calcLine = ({ quantity, unitPrice, discount = 0, gstRate = 0 }) => {
  const lineSubtotal = money(quantity * unitPrice);
  const taxableAmount = money(lineSubtotal - discount);
  const gstAmount = money((taxableAmount * gstRate) / 100);
  return { lineSubtotal, taxableAmount, gstAmount, lineTotal: money(taxableAmount + gstAmount) };
};

const calcTotals = (lines) => {
  const sum = (k) => money(lines.reduce((s, l) => s + Number(l[k]), 0));
  return {
    subtotal: sum("lineSubtotal"),
    discountTotal: sum("discount"),
    taxableTotal: sum("taxableAmount"),
    gstTotal: sum("gstAmount"),
    grandTotal: sum("lineTotal"),
  };
};

const paymentStatusFor = (paid, total) => (paid <= 0 && total > 0 ? "UNPAID" : paid + 0.001 >= total ? "PAID" : "PARTIALLY_PAID");
/** Supplier ko is PO ka kul dena: PO ki rakam - wapas gaya maal */
const netTotal = (po, returned = po.returnedValue) => Math.max(0, money(Number(po.grandTotal) - Number(returned)));

// ---------- jaanch ----------
const findAccessible = async (actor, id, { transaction, lock } = {}) => {
  const po = await PurchaseOrder.findByPk(id, { transaction, ...(lock ? { lock: transaction.LOCK.UPDATE } : {}) });
  if (!po || !canAccessShop(actor, po.shopId)) throw notFound();
  return po;
};

/** Supplier usi shop ka aur chalu ho */
const checkSupplier = async (supplierId, shopId, transaction) => {
  const supplier = await Supplier.findByPk(supplierId, { attributes: ["id", "shopId", "status"], transaction });
  if (!supplier || supplier.shopId !== shopId) throw fieldError(400, "SUPPLIER_INVALID", "supplierId");
  if (supplier.status !== "active") throw fieldError(400, "SUPPLIER_INACTIVE", "supplierId");
  return supplier;
};

/** Har pack is shop ka (global ya apna) aur chalu ho -> { variantId: variant } */
const checkVariants = async (items, shopId, transaction) => {
  const variants = await ProductVariant.findAll({
    where: { id: items.map((i) => i.variantId) },
    include: [{ model: Product, as: "product", attributes: ["id", "shopId", "status"] }],
    transaction,
  });
  const byId = new Map(variants.map((v) => [v.id, v]));
  items.forEach((item, i) => {
    const v = byId.get(item.variantId);
    if (!v || (v.product.shopId !== null && v.product.shopId !== shopId)) throw fieldError(400, "VARIANT_INVALID", `items.${i}.variantId`);
    if (v.status !== "active" || v.product.status !== "active") throw fieldError(400, "PRODUCT_INACTIVE", `items.${i}.variantId`);
  });
  return byId;
};

/** Items + unka hisaab -> rows (PO id ke saath) */
const buildItems = (items, variants, purchaseOrderId) =>
  items.map((item, i) => ({
    purchaseOrderId,
    productId: variants.get(item.variantId).productId,
    variantId: item.variantId,
    quantity: item.quantity,
    unitPrice: item.unitPrice,
    discount: item.discount,
    gstRate: item.gstRate,
    sortOrder: i,
    ...calcLine(item),
  }));

// ---------- bahar bhejne layak ----------
const packName = (variant, product) => variant.name || `${Number(variant.packSize)} ${product.unit}`;

const serialize = (po) => {
  const grandTotal = money(po.grandTotal);
  const amountPaid = money(po.amountPaid);
  const items = (po.items || [])
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((i) => ({
      id: i.id,
      productId: i.productId,
      variantId: i.variantId,
      product: { id: i.product.id, name: i.product.name, unit: i.product.unit },
      variant: { id: i.variant.id, name: packName(i.variant, i.product), sku: i.variant.sku },
      quantity: qty(i.quantity),
      receivedQuantity: qty(i.receivedQuantity),
      pendingQuantity: qty(i.quantity - i.receivedQuantity),
      unitPrice: money(i.unitPrice),
      discount: money(i.discount),
      gstRate: Number(i.gstRate),
      lineSubtotal: money(i.lineSubtotal),
      taxableAmount: money(i.taxableAmount),
      gstAmount: money(i.gstAmount),
      lineTotal: money(i.lineTotal),
    }));
  return {
    id: po.id,
    poNumber: po.poNumber,
    shopId: po.shopId,
    shop: po.shop ? { id: po.shop.id, name: po.shop.name } : null,
    supplier: po.supplier ? { id: po.supplier.id, name: po.supplier.name, phone: po.supplier.phone, status: po.supplier.status } : null,
    status: po.status,
    purchaseDate: po.purchaseDate,
    expectedDate: po.expectedDate,
    supplierInvoiceNo: po.supplierInvoiceNo,
    supplierInvoiceDate: po.supplierInvoiceDate,
    notes: po.notes,
    totals: {
      subtotal: money(po.subtotal),
      discountTotal: money(po.discountTotal),
      taxableTotal: money(po.taxableTotal),
      gstTotal: money(po.gstTotal),
      grandTotal,
      receivedValue: money(po.receivedValue),
      returnedValue: money(po.returnedValue), // supplier ko wapas
    },
    paymentStatus: po.paymentStatus,
    amountPaid,
    amountDue: Math.max(0, money(netTotal(po) - amountPaid)),
    items,
    receipts: (po.receipts || [])
      .sort((a, b) => b.id - a.id)
      .map((r) => ({
        id: r.id,
        receivedDate: r.receivedDate,
        supplierInvoiceNo: r.supplierInvoiceNo,
        note: r.note,
        value: money(r.value),
        user: r.user ? { id: r.user.id, name: r.user.name || r.user.email } : null,
        createdAt: r.createdAt,
        items: r.items.map((ri) => {
          const line = items.find((i) => i.id === ri.purchaseOrderItemId);
          return { itemId: ri.purchaseOrderItemId, quantity: qty(ri.quantity), batchNumber: ri.batchNumber, expiryDate: ri.expiryDate, name: line ? `${line.product.name} · ${line.variant.name}` : "" };
        }),
      })),
    payments: (po.payments || [])
      .sort((a, b) => b.id - a.id)
      .map((p) => ({
        id: p.id,
        amount: money(p.amount),
        paymentDate: p.paymentDate,
        method: p.method,
        reference: p.reference,
        note: p.note,
        user: p.user ? { id: p.user.id, name: p.user.name || p.user.email } : null,
        createdAt: p.createdAt,
      })),
    // UI ke buttons (backend phir bhi jaanchta hai)
    can: {
      editItems: CAN.editItems.includes(po.status),
      order: CAN.order.includes(po.status),
      receive: CAN.receive.includes(po.status),
      cancel: CAN.cancel.includes(po.status) && amountPaid === 0,
      pay: CAN.pay.includes(po.status) && amountPaid < netTotal(po),
      editDetails: CAN.editDetails.includes(po.status),
    },
    orderedAt: po.orderedAt,
    cancelledAt: po.cancelledAt,
    cancelReason: po.cancelReason,
    createdAt: po.createdAt,
    updatedAt: po.updatedAt,
  };
};

const userAttrs = ["id", "name", "email"];
const fullInclude = [
  { model: Shop, as: "shop", attributes: ["id", "name"] },
  { model: Supplier, as: "supplier", attributes: ["id", "name", "phone", "status"] },
  {
    model: PurchaseOrderItem,
    as: "items",
    include: [
      { model: Product, as: "product", attributes: ["id", "name", "unit"] },
      { model: ProductVariant, as: "variant", attributes: ["id", "name", "packSize", "sku"] },
    ],
  },
  { model: PurchaseReceipt, as: "receipts", include: [{ model: PurchaseReceiptItem, as: "items" }, { model: User, as: "user", attributes: userAttrs }] },
  { model: PurchasePayment, as: "payments", include: [{ model: User, as: "user", attributes: userAttrs }] },
];

// ---------- APIs ----------
export const getPurchase = async (actor, id) => {
  await findAccessible(actor, id);
  return serialize(await PurchaseOrder.findByPk(id, { include: fullInclude }));
};

export const createPurchase = async (actor, data) => {
  const shopId = await resolveActorShop(actor, data.shopId);
  const id = await sequelize.transaction(async (transaction) => {
    await checkSupplier(data.supplierId, shopId, transaction);
    const variants = await checkVariants(data.items, shopId, transaction);
    const lines = buildItems(data.items, variants, null);
    const po = await PurchaseOrder.create(
      {
        shopId,
        supplierId: data.supplierId,
        status: data.status,
        purchaseDate: data.purchaseDate,
        expectedDate: data.expectedDate,
        supplierInvoiceNo: data.supplierInvoiceNo,
        supplierInvoiceDate: data.supplierInvoiceDate,
        notes: data.notes,
        orderedAt: data.status === "ORDERED" ? new Date() : null,
        createdBy: actor.id,
        ...calcTotals(lines),
      },
      { transaction }
    );
    await po.update({ poNumber: `PO-${String(po.id).padStart(5, "0")}` }, { transaction });
    await PurchaseOrderItem.bulkCreate(lines.map((l) => ({ ...l, purchaseOrderId: po.id })), { transaction });
    return po.id;
  });
  return getPurchase(actor, id);
};

/** DRAFT: sab badal sakta hai. Baad mein: sirf bill no./tareekh/note. Items bheje to poori list. */
export const updatePurchase = async (actor, id, changes) => {
  await sequelize.transaction(async (transaction) => {
    const po = await findAccessible(actor, id, { transaction, lock: true });
    const { items, ...fields } = changes;
    const touchesOrder = items !== undefined || fields.supplierId !== undefined;
    if (touchesOrder && !CAN.editItems.includes(po.status)) throw stateError("PURCHASE_LOCKED", po.status);
    if (!CAN.editDetails.includes(po.status)) throw stateError("PURCHASE_LOCKED", po.status);

    if (fields.supplierId !== undefined) await checkSupplier(fields.supplierId, po.shopId, transaction);
    if (items) {
      const variants = await checkVariants(items, po.shopId, transaction);
      const lines = buildItems(items, variants, po.id);
      await PurchaseOrderItem.destroy({ where: { purchaseOrderId: po.id }, transaction });
      await PurchaseOrderItem.bulkCreate(lines, { transaction });
      Object.assign(fields, calcTotals(lines));
    }
    await po.update(fields, { transaction });
  });
  return getPurchase(actor, id);
};

/** DRAFT -> ORDERED (supplier ko bhej diya) */
export const markOrdered = async (actor, id) => {
  await sequelize.transaction(async (transaction) => {
    const po = await findAccessible(actor, id, { transaction, lock: true });
    if (!CAN.order.includes(po.status)) throw stateError("PURCHASE_NOT_DRAFT", po.status);
    await checkSupplier(po.supplierId, po.shopId, transaction);
    await po.update({ status: "ORDERED", orderedAt: new Date() }, { transaction });
  });
  return getPurchase(actor, id);
};

/**
 * Maal aaya. Har line: pending se zyada nahi.
 * Ek transaction: receipt + line ka received + stock (+) + supplier khata (kharid) + PO status.
 */
export const receivePurchase = async (actor, id, { receivedDate, supplierInvoiceNo, note, items }) => {
  await sequelize.transaction(async (transaction) => {
    const po = await findAccessible(actor, id, { transaction, lock: true });
    if (!CAN.receive.includes(po.status)) throw stateError("PURCHASE_NOT_RECEIVABLE", po.status);

    const lines = await PurchaseOrderItem.findAll({ where: { purchaseOrderId: po.id }, transaction });
    const byId = new Map(lines.map((l) => [l.id, l]));
    let value = 0;
    items.forEach((it, i) => {
      if (it.quantity <= 0) return; // is baar nahi aaya
      const line = byId.get(it.itemId);
      if (!line) throw fieldError(400, "ITEM_INVALID", `items.${i}.itemId`);
      const pending = qty(line.quantity - line.receivedQuantity);
      if (it.quantity > pending) throw fieldError(409, "RECEIVE_TOO_MUCH", `items.${i}.quantity`, { pending });
      value += (Number(line.lineTotal) / Number(line.quantity)) * it.quantity; // GST/discount samet anupaat
    });
    value = money(value);

    const receipt = await PurchaseReceipt.create(
      { purchaseOrderId: po.id, shopId: po.shopId, receivedDate, supplierInvoiceNo, note, value, createdBy: actor.id },
      { transaction }
    );
    for (const it of items.filter((x) => x.quantity > 0)) {
      const line = byId.get(it.itemId);
      await line.update({ receivedQuantity: qty(Number(line.receivedQuantity) + it.quantity) }, { transaction });
      // Stock: inventory module ka hi rasta (itihaas + lock + niyam wahi)
      // Kai batch: har batch ki alag entry. Batch ka kharid daam = is PO ka asli daam (discount ke baad, GST ke bina)
      const unitCost = money(Number(line.taxableAmount) / Number(line.quantity));
      const parts = it.batches?.length ? it.batches.map(({ quantity, ...b }) => ({ quantity, batch: { ...b, purchasePrice: unitCost } })) : [{ quantity: it.quantity }];
      for (const part of parts) {
        const { batches } = await applyStockMovement(
          {
            shopId: po.shopId,
            variantId: line.variantId,
            type: "add",
            reason: "purchase",
            quantity: part.quantity,
            batch: part.batch,
            movementDate: receivedDate,
            note: [po.poNumber, supplierInvoiceNo].filter(Boolean).join(" · "),
            referenceType: "purchase_receipt",
            referenceId: receipt.id,
            userId: actor.id,
          },
          { transaction }
        );
        const { batchId, batchNumber, expiryDate } = batches[0];
        await PurchaseReceiptItem.create(
          { receiptId: receipt.id, purchaseOrderItemId: line.id, variantId: line.variantId, quantity: part.quantity, batchId, batchNumber, expiryDate },
          { transaction }
        );
      }
    }
    // Supplier ka baaki: jitna maal aaya utni kharid
    await recordSupplierTransaction(
      {
        supplierId: po.supplierId,
        type: "purchase",
        amount: value,
        entryDate: receivedDate,
        referenceType: "purchase_receipt",
        referenceId: receipt.id,
        referenceNo: po.poNumber,
        note: supplierInvoiceNo ? `Bill ${supplierInvoiceNo}` : null,
        createdBy: actor.id,
      },
      { transaction }
    );

    const allIn = lines.every((l) => qty(l.quantity - l.receivedQuantity) <= 0);
    await po.update(
      {
        status: allIn ? "RECEIVED" : "PARTIALLY_RECEIVED",
        receivedValue: money(Number(po.receivedValue) + value),
        ...(supplierInvoiceNo && !po.supplierInvoiceNo ? { supplierInvoiceNo } : {}),
      },
      { transaction }
    );
  });
  return getPurchase(actor, id);
};

/** Cancel: sirf jab kuch aaya na ho aur payment na hui ho */
export const cancelPurchase = async (actor, id, { reason }) => {
  await sequelize.transaction(async (transaction) => {
    const po = await findAccessible(actor, id, { transaction, lock: true });
    if (!CAN.cancel.includes(po.status)) throw stateError("PURCHASE_NOT_CANCELLABLE", po.status);
    if (Number(po.amountPaid) > 0) throw new AppError("Payments exist for this order", 409, { code: "PURCHASE_HAS_PAYMENTS" });
    await po.update({ status: "CANCELLED", cancelledAt: new Date(), cancelReason: reason }, { transaction });
  });
  return getPurchase(actor, id);
};

/** Supplier ko payment (is PO ke against): PO ka paid + supplier khata */
export const recordPayment = async (actor, id, data) => {
  await sequelize.transaction(async (transaction) => {
    const po = await findAccessible(actor, id, { transaction, lock: true });
    if (!CAN.pay.includes(po.status)) throw stateError("PURCHASE_NOT_PAYABLE", po.status);
    const due = Math.max(0, money(netTotal(po) - Number(po.amountPaid)));
    if (data.amount > due) throw fieldError(409, "PAYMENT_EXCEEDS_DUE", "amount", { due });

    const payment = await PurchasePayment.create({ ...data, purchaseOrderId: po.id, shopId: po.shopId, createdBy: actor.id }, { transaction });
    const paid = money(Number(po.amountPaid) + data.amount);
    await po.update({ amountPaid: paid, paymentStatus: paymentStatusFor(paid, netTotal(po)) }, { transaction });
    await recordSupplierTransaction(
      {
        supplierId: po.supplierId,
        type: "payment",
        amount: data.amount,
        entryDate: data.paymentDate,
        referenceType: "purchase_payment",
        referenceId: payment.id,
        referenceNo: po.poNumber,
        note: [data.method, data.reference].filter(Boolean).join(" · "),
        createdBy: actor.id,
      },
      { transaction }
    );
  });
  return getPurchase(actor, id);
};

/** Returns module: maal supplier ko wapas gaya (PO pehle se LOCK, usi transaction mein) -> PO ka baaki ghatao */
export const applyPurchaseReturn = async (po, value, { transaction }) => {
  const returnedValue = money(Number(po.returnedValue) + value);
  await po.update({ returnedValue, paymentStatus: paymentStatusFor(Number(po.amountPaid), netTotal(po, returnedValue)) }, { transaction });
};

const listInclude = [
  { model: Supplier, as: "supplier", attributes: ["id", "name"] },
  { model: Shop, as: "shop", attributes: ["id", "name"] },
];

export const listPurchases = async (actor, { search, status, paymentStatus, supplierId, shopId, from, to, page = 1, limit = 20 }) => {
  const where = { [Op.and]: [] };
  if (isPlatform(actor)) {
    if (shopId) where.shopId = shopId;
  } else {
    where.shopId = actor.shopId;
  }
  if (status) where.status = status;
  if (paymentStatus) where.paymentStatus = paymentStatus;
  if (supplierId) where.supplierId = supplierId;
  if (from) where[Op.and].push({ purchaseDate: { [Op.gte]: from } });
  if (to) where[Op.and].push({ purchaseDate: { [Op.lte]: to } });
  if (search) {
    const like = { [Op.iLike]: `%${escapeLike(search)}%` };
    where[Op.and].push({ [Op.or]: [{ poNumber: like }, { supplierInvoiceNo: like }, { "$supplier.name$": like }] });
  }

  const { rows, count } = await PurchaseOrder.findAndCountAll({
    where,
    include: listInclude,
    attributes: {
      include: [
        [sequelize.literal(`(SELECT COUNT(*) FROM purchase_order_items i WHERE i.purchase_order_id = "PurchaseOrder"."id")`), "itemCount"],
        [sequelize.literal(`(SELECT COALESCE(SUM(i.quantity), 0) FROM purchase_order_items i WHERE i.purchase_order_id = "PurchaseOrder"."id")`), "orderedQty"],
        [sequelize.literal(`(SELECT COALESCE(SUM(i.received_quantity), 0) FROM purchase_order_items i WHERE i.purchase_order_id = "PurchaseOrder"."id")`), "receivedQty"],
      ],
    },
    order: [["purchaseDate", "DESC"], ["id", "DESC"]],
    limit,
    offset: (page - 1) * limit,
  });

  return {
    purchases: rows.map((po) => ({
      id: po.id,
      poNumber: po.poNumber,
      shop: po.shop ? { id: po.shop.id, name: po.shop.name } : null,
      supplier: po.supplier ? { id: po.supplier.id, name: po.supplier.name } : null,
      status: po.status,
      purchaseDate: po.purchaseDate,
      supplierInvoiceNo: po.supplierInvoiceNo,
      grandTotal: money(po.grandTotal),
      amountPaid: money(po.amountPaid),
      paymentStatus: po.paymentStatus,
      itemCount: Number(po.get("itemCount")),
      orderedQty: qty(po.get("orderedQty")),
      receivedQty: qty(po.get("receivedQty")),
    })),
    pagination: { page, limit, total: count, pages: Math.max(1, Math.ceil(count / limit)) },
  };
};

/** PO mein jodne ke liye pack khojo: shop ke chalu pack, shop ka apna kharid daam (ho to) ke saath */
export const lookupVariants = async (actor, { shopId, search }) => {
  const shop = await resolveActorShop(actor, shopId);
  const replacements = { shopId: shop };
  let where = "";
  if (search) {
    where = " AND (p.name ILIKE :search OR v.sku ILIKE :search OR v.barcode ILIKE :search)";
    replacements.search = `%${escapeLike(search)}%`;
  }
  const rows = await sequelize.query(
    `SELECT v.id AS "variantId", v.name AS "variantName", v.pack_size AS "packSize", v.sku, p.id AS "productId", p.name AS "productName",
            p.unit, p.gst_rate AS "gstRate", COALESCE(sp.purchase_price, v.purchase_price) AS "purchasePrice"
     FROM product_variants v
     JOIN products p ON p.id = v.product_id
     LEFT JOIN variant_shop_prices sp ON sp.variant_id = v.id AND sp.shop_id = :shopId
     WHERE (p.shop_id IS NULL OR p.shop_id = :shopId) AND p.status = 'active' AND v.status = 'active' ${where}
     ORDER BY p.name, v.sort_order, v.id LIMIT 20`,
    { replacements, type: QueryTypes.SELECT }
  );
  return rows.map((r) => ({
    variantId: r.variantId,
    productId: r.productId,
    productName: r.productName,
    variantName: r.variantName || `${Number(r.packSize)} ${r.unit}`,
    sku: r.sku,
    unit: r.unit,
    gstRate: Number(r.gstRate),
    purchasePrice: money(r.purchasePrice),
  }));
};
