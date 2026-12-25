import { Op } from "sequelize";
import sequelize from "../../../config/db.js";
import AppError from "../../../core/AppError.js";
import { Invoice, InvoiceItem, InvoiceCounter } from "../models/index.js";
import { Order, OrderItem } from "../../orders/index.js";
import { Shop } from "../../shops/index.js";
import { User, isPlatform } from "../../authentication/index.js";
import { BULK_PDF_MAX, INVOICE_ORDER_STATUSES } from "../config/invoice.options.js";
import { money, todayInIndia, financialYear, invoiceNumber, supplyTypeFor, splitGst, amountInWords } from "./invoiceMath.js";

// Kaun kya:
//   platform           -> sab invoices (?shopId= se filter)
//   shop + invoice.view (SHOP_ADMIN) -> apni shop ke
//   self (CUSTOMER)    -> apne orders ke
// Invoice order ke data se banta hai (lines/rakam order jaisi hi; GST ka CGST/SGST/IGST bantwara yahan).
// Payment ka hisaab nahi: payment status order se (payments module) dikhaya jata hai.

const notFound = () => new AppError("Invoice not found", 404, { code: "INVOICE_NOT_FOUND" });

const accessWhere = (actor) => {
  if (isPlatform(actor)) return {};
  if (actor.role.scope === "shop" && actor.permissions.includes("invoice.view")) return { shopId: actor.shopId };
  if (actor.role.scope === "self") return { customerId: actor.id };
  return null;
};

const sellerFrom = (shop) => ({
  name: shop.name,
  address: shop.address,
  city: shop.city,
  state: shop.state,
  pincode: shop.pincode,
  phone: shop.phone,
  email: shop.email,
  gstNumber: shop.gstNumber,
});

/**
 * Order ka invoice (pehle se ho to wahi: ek order ka ek hi bill).
 * Transaction ke andar chalta hai (orders ke status badlaav ke saath). Order row LOCK:
 * ek saath do "generate" -> doosra pehle wala hi paata hai. Number: shop + financial year ka kram (counter LOCK).
 */
export const createInvoiceForOrder = async (orderId, { transaction }) => {
  const order = await Order.findByPk(orderId, { lock: transaction.LOCK.UPDATE, transaction });
  if (!order) throw new AppError("Order not found", 404, { code: "ORDER_NOT_FOUND" });

  const existing = await Invoice.findOne({ where: { orderId }, transaction });
  if (existing) return { id: existing.id, created: false };
  if (!INVOICE_ORDER_STATUSES.includes(order.status)) {
    throw new AppError("Invoice can be made only for confirmed orders", 409, { code: "INVOICE_NOT_ALLOWED", params: { status: order.status } });
  }

  const [shop, items, customer] = await Promise.all([
    Shop.findByPk(order.shopId, { transaction }),
    OrderItem.findAll({ where: { orderId }, order: [["id", "ASC"]], transaction }),
    order.customerId ? User.findByPk(order.customerId, { attributes: ["email"], transaction }) : null,
  ]);

  const invoiceDate = todayInIndia();
  const fy = financialYear(invoiceDate);
  await InvoiceCounter.findOrCreate({ where: { shopId: shop.id, financialYear: fy }, defaults: { lastNumber: 0 }, transaction });
  const counter = await InvoiceCounter.findOne({ where: { shopId: shop.id, financialYear: fy }, lock: transaction.LOCK.UPDATE, transaction });
  const sequence = counter.lastNumber + 1;
  await counter.update({ lastNumber: sequence }, { transaction });

  // Place of supply: ghar delivery -> delivery pate ka rajya; pickup -> shop ka rajya
  const placeOfSupply = (order.fulfillment === "delivery" ? order.deliveryAddress?.state : shop.state) || shop.state || null;
  const supplyType = supplyTypeFor(shop.state, placeOfSupply);

  const lines = items.map((i, idx) => {
    const tax = splitGst(i.gstAmount, supplyType);
    return {
      lineNo: idx + 1,
      productName: i.productName,
      variantName: i.variantName,
      sku: i.sku,
      batches: i.batches || null,
      quantity: i.quantity,
      unitPrice: money(i.unitPrice),
      taxInclusive: i.taxInclusive,
      grossAmount: money(i.grossAmount),
      discount: money(i.discount),
      taxableAmount: money(i.taxableAmount),
      gstRate: Number(i.gstRate),
      cgstAmount: tax.cgst,
      sgstAmount: tax.sgst,
      igstAmount: tax.igst,
      gstAmount: money(i.gstAmount),
      lineTotal: money(i.lineTotal),
    };
  });
  const sum = (k) => money(lines.reduce((s, l) => s + l[k], 0));
  const deliveryCharge = money(order.deliveryCharge);

  const invoice = await Invoice.create(
    {
      invoiceNumber: invoiceNumber(fy, sequence),
      financialYear: fy,
      sequence,
      shopId: shop.id,
      orderId: order.id,
      customerId: order.customerId,
      invoiceDate,
      orderNumber: order.orderNumber,
      orderDate: order.createdAt,
      fulfillment: order.fulfillment,
      paymentMethod: order.paymentMethod,
      seller: sellerFrom(shop),
      buyer: { ...order.billingAddress, email: customer?.email || null },
      shippingAddress: order.fulfillment === "delivery" ? order.deliveryAddress : null,
      placeOfSupply,
      supplyType,
      subtotal: sum("grossAmount"),
      discountTotal: sum("discount"),
      taxableTotal: sum("taxableAmount"),
      cgstTotal: sum("cgstAmount"),
      sgstTotal: sum("sgstAmount"),
      igstTotal: sum("igstAmount"),
      gstTotal: sum("gstAmount"),
      deliveryCharge,
      grandTotal: money(sum("lineTotal") + deliveryCharge),
    },
    { transaction }
  );
  await InvoiceItem.bulkCreate(lines.map((l) => ({ ...l, invoiceId: invoice.id })), { transaction });
  return { id: invoice.id, created: true };
};

/** Order cancel: bill void (number aur kaagaz bache rehte hain, sirf "CANCELLED") */
export const voidInvoiceForOrder = async (orderId, reason, { transaction }) => {
  const invoice = await Invoice.findOne({ where: { orderId, status: "ISSUED" }, lock: transaction.LOCK.UPDATE, transaction });
  if (invoice) await invoice.update({ status: "CANCELLED", cancelledAt: new Date(), cancelReason: reason || null }, { transaction });
};

// ---------- bahar bhejne layak ----------
const fullInclude = [
  { model: InvoiceItem, as: "items" },
  { model: Order, as: "order", attributes: ["id", "status", "paymentStatus", "channel"] },
  { model: Shop, as: "shop", attributes: ["id", "name"] },
];

export const serialize = (inv) => ({
  id: inv.id,
  invoiceNumber: inv.invoiceNumber,
  financialYear: inv.financialYear,
  status: inv.status,
  invoiceDate: inv.invoiceDate,
  shop: inv.shop ? { id: inv.shop.id, name: inv.shop.name } : null,
  order: {
    id: inv.orderId,
    orderNumber: inv.orderNumber,
    orderDate: inv.orderDate,
    status: inv.order?.status ?? null,
    channel: inv.order?.channel ?? "online", // pos: counter bill
    paymentStatus: inv.order?.paymentStatus ?? null, // payments module ka (yahan copy nahi)
  },
  fulfillment: inv.fulfillment,
  paymentMethod: inv.paymentMethod,
  seller: inv.seller,
  buyer: inv.buyer,
  shippingAddress: inv.shippingAddress,
  placeOfSupply: inv.placeOfSupply,
  supplyType: inv.supplyType,
  items: (inv.items || [])
    .sort((a, b) => a.lineNo - b.lineNo)
    .map((i) => ({
      lineNo: i.lineNo,
      productName: i.productName,
      variantName: i.variantName,
      sku: i.sku,
      batches: i.batches || [],
      quantity: i.quantity,
      unitPrice: money(i.unitPrice),
      taxInclusive: i.taxInclusive,
      grossAmount: money(i.grossAmount),
      discount: money(i.discount),
      taxableAmount: money(i.taxableAmount),
      gstRate: Number(i.gstRate),
      cgstAmount: money(i.cgstAmount),
      sgstAmount: money(i.sgstAmount),
      igstAmount: money(i.igstAmount),
      gstAmount: money(i.gstAmount),
      lineTotal: money(i.lineTotal),
    })),
  totals: {
    subtotal: money(inv.subtotal),
    discountTotal: money(inv.discountTotal),
    taxableTotal: money(inv.taxableTotal),
    cgstTotal: money(inv.cgstTotal),
    sgstTotal: money(inv.sgstTotal),
    igstTotal: money(inv.igstTotal),
    gstTotal: money(inv.gstTotal),
    deliveryCharge: money(inv.deliveryCharge),
    grandTotal: money(inv.grandTotal),
  },
  amountInWords: amountInWords(inv.grandTotal),
  cancelledAt: inv.cancelledAt,
  cancelReason: inv.cancelReason,
  createdAt: inv.createdAt,
});

const findAccessible = async (actor, where) => {
  const scope = accessWhere(actor);
  if (!scope) throw notFound();
  const inv = await Invoice.findOne({ where: { ...where, ...scope }, include: fullInclude });
  if (!inv) throw notFound();
  return inv;
};

export const getInvoice = async (actor, id) => serialize(await findAccessible(actor, { id }));
export const getInvoiceByOrder = async (actor, orderId) => serialize(await findAccessible(actor, { orderId }));
/** PDF ke liye (serialize kiya hua) */
export const loadForPdf = getInvoice;

/**
 * Shop / platform: purane (module se pehle confirm hue) order ka invoice haath se.
 * Pehle se ho to wahi (200), naya bana to 201.
 */
export const generateInvoice = async (actor, { orderId }) => {
  const scope = isPlatform(actor) ? {} : actor.role.scope === "shop" ? { shopId: actor.shopId } : null;
  if (!scope || !(await Order.findOne({ where: { id: orderId, ...scope }, attributes: ["id"] }))) {
    throw new AppError("Order not found", 404, { code: "ORDER_NOT_FOUND" });
  }
  const { id, created } = await sequelize.transaction((transaction) => createInvoiceForOrder(orderId, { transaction }));
  return { invoice: await getInvoice(actor, id), created };
};

// ---------- itihaas (list) ----------
const escapeLike = (text) => text.replace(/[%_\\]/g, "\\$&");

/** Pahunch + filters -> where (list aur bulk PDF dono: jo dikhe wahi file mein) */
const filterWhere = (actor, { search, status, supplyType, from, to, shopId }) => {
  const scope = accessWhere(actor);
  if (!scope) throw new AppError("You do not have permission to do this", 403, { code: "PERMISSION_DENIED" });
  const where = { ...scope };
  if (shopId && isPlatform(actor)) where.shopId = shopId;
  if (status) where.status = status;
  if (supplyType) where.supplyType = supplyType;
  if (from || to) where.invoiceDate = { ...(from ? { [Op.gte]: from } : {}), ...(to ? { [Op.lte]: to } : {}) };
  if (search) {
    const like = `%${escapeLike(search)}%`;
    where[Op.or] = [
      { invoiceNumber: { [Op.iLike]: like } },
      { orderNumber: { [Op.iLike]: like } },
      sequelize.where(sequelize.literal(`"Invoice"."buyer"->>'name'`), { [Op.iLike]: like }),
      sequelize.where(sequelize.literal(`"Invoice"."buyer"->>'phone'`), { [Op.iLike]: like }),
    ];
  }
  return where;
};

/** Bulk PDF: filter ke saare bill, purane pehle (shop -> tareekh -> number). Customer nahi: unke bill ek-ek karke */
export const loadManyForPdf = async (actor, filters) => {
  if (actor.role.scope === "self") throw new AppError("You do not have permission to do this", 403, { code: "PERMISSION_DENIED" });
  const where = filterWhere(actor, filters);
  const count = await Invoice.count({ where });
  if (!count) throw new AppError("No invoices match these filters", 404, { code: "INVOICES_EMPTY" });
  if (count > BULK_PDF_MAX) {
    throw new AppError(`Too many invoices for one PDF (max ${BULK_PDF_MAX})`, 400, { code: "INVOICES_TOO_MANY", params: { count, max: BULK_PDF_MAX } });
  }
  const rows = await Invoice.findAll({ where, include: fullInclude, order: [["shopId", "ASC"], ["invoiceDate", "ASC"], ["id", "ASC"]] });
  return rows.map(serialize);
};

export const listInvoices = async (actor, { page = 1, limit = 20, ...filters }) => {
  const where = filterWhere(actor, filters);
  const [{ rows, count }, sums] = await Promise.all([
    Invoice.findAndCountAll({
      where,
      include: [
        { model: Shop, as: "shop", attributes: ["id", "name"] },
        { model: Order, as: "order", attributes: ["id", "status", "paymentStatus"] },
      ],
      order: [["invoiceDate", "DESC"], ["id", "DESC"]],
      limit,
      offset: (page - 1) * limit,
    }),
    // Chalu (ISSUED) bills ka jod: filters ke hisaab se (GST report jaisa)
    Invoice.findOne({
      where: { ...where, status: "ISSUED" },
      attributes: [
        [sequelize.fn("COUNT", sequelize.col("id")), "count"],
        [sequelize.fn("COALESCE", sequelize.fn("SUM", sequelize.col("taxable_total")), 0), "taxable"],
        [sequelize.fn("COALESCE", sequelize.fn("SUM", sequelize.col("gst_total")), 0), "gst"],
        [sequelize.fn("COALESCE", sequelize.fn("SUM", sequelize.col("grand_total")), 0), "total"],
      ],
      raw: true,
    }),
  ]);

  return {
    invoices: rows.map((inv) => ({
      id: inv.id,
      invoiceNumber: inv.invoiceNumber,
      status: inv.status,
      invoiceDate: inv.invoiceDate,
      shop: inv.shop ? { id: inv.shop.id, name: inv.shop.name } : null,
      order: { id: inv.orderId, orderNumber: inv.orderNumber, paymentStatus: inv.order?.paymentStatus ?? null },
      buyerName: inv.buyer?.name,
      buyerPhone: inv.buyer?.phone,
      supplyType: inv.supplyType,
      gstTotal: money(inv.gstTotal),
      grandTotal: money(inv.grandTotal),
    })),
    summary: { count: Number(sums.count), taxable: money(sums.taxable), gst: money(sums.gst), total: money(sums.total) },
    pagination: { page, limit, total: count, pages: Math.max(1, Math.ceil(count / limit)) },
  };
};
