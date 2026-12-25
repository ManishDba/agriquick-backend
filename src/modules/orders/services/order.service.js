import { Op, QueryTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import AppError from "../../../core/AppError.js";
import { Order, OrderItem, OrderStatusHistory, CustomerAddress } from "../models/index.js";
import { Shop } from "../../shops/index.js";
import { User, isPlatform } from "../../authentication/index.js";
import { CartItem, assertCartReady, resolveShoppingShop, saleLine } from "../../cart/index.js";
import { reserveStock, releaseStock, applyStockMovement, returnReferenceStock } from "../../inventory/index.js";
import { emitOrderStatusChange, emitOrderPlaced } from "./orderEvents.js";
import { NEXT_STATUS, CUSTOMER_CANCEL, DISCOUNT_STATUSES, STOCK_OUT_STATUSES, ORDER_STATUSES, deliveryCharge } from "../config/order.options.js";
import { assertCheckoutMethod, codAdvanceFor } from "../../payments/services/shopPaymentConfig.js";
import { advanceFor, advanceDue } from "./advance.js"; // halka module (import ka chakkar nahi)

// Kaun kya:
//   platform (SUPER_ADMIN)              -> sab orders dekhe/sambhale (?shopId= se filter)
//   shop + order.manage (SHOP_ADMIN)     -> apni shop ke orders dekhe/sambhale
//   self (CUSTOMER)                      -> apne orders dekhe, cart se order de, shuru mein cancel kare
//   shop + delivery.update, bina order.manage (DELIVERY_PARTNER) -> sirf apne assign hue orders (delivery module)
// Stock (inventory module, ek hi jagah ka logic):
//   order -> reserveStock (available ghata, haath ka nahi)  | cancel -> releaseStock
//   maal shop se nikla (OUT_FOR_DELIVERY / DELIVERED) -> releaseStock + applyStockMovement(remove, sale), ek hi baar
// Payment ka hisaab payments module ka: yahan sirf method + status (PENDING).

const money = (v) => Math.round(Number(v || 0) * 100) / 100;
const notFound = () => new AppError("Order not found", 404, { code: "ORDER_NOT_FOUND" });

const isManager = (actor) => isPlatform(actor) || (actor.role.scope === "shop" && actor.permissions.includes("order.manage"));

/** Actor ko dikhne wale orders ka where; null = koi nahi */
const accessWhere = (actor) => {
  if (isPlatform(actor)) return {};
  if (isManager(actor)) return { shopId: actor.shopId };
  if (actor.role.scope === "self") return { customerId: actor.id };
  if (actor.role.scope === "shop" && actor.permissions.includes("delivery.update")) return { shopId: actor.shopId, deliveryPartnerId: actor.id };
  return null;
};

const findAccessible = async (actor, id, { transaction, lock } = {}) => {
  const where = accessWhere(actor);
  if (!where) throw notFound();
  const order = await Order.findOne({ where: { ...where, id }, transaction, lock: lock ? transaction.LOCK.UPDATE : undefined });
  if (!order) throw notFound();
  return order;
};

// ---------- hisaab ----------
/** Order discount ko lines mein baanto (gross ke hisaab se; bacha paisa aakhri line mein) */
const allocateDiscount = (lines, discount) => {
  const gross = lines.reduce((s, l) => s + money(l.unitPrice * l.quantity), 0);
  let left = money(discount);
  return lines.map((l, i) => {
    const lineGross = money(l.unitPrice * l.quantity);
    const share = i === lines.length - 1 ? left : gross > 0 ? money((discount * lineGross) / gross) : 0;
    const d = Math.min(lineGross, Math.max(0, share));
    left = money(left - d);
    return d;
  });
};

/** Lines (unitPrice, quantity, gstRate, taxInclusive) + discount -> line amounts + order totals */
export const calcOrder = (lines, { discount = 0, charge = 0 }) => {
  const shares = allocateDiscount(lines, discount);
  const amounts = lines.map((l, i) => {
    const c = saleLine({ price: l.unitPrice, quantity: l.quantity, gstRate: Number(l.gstRate), taxInclusive: l.taxInclusive, discount: shares[i] });
    return { grossAmount: c.gross, discount: c.discount, taxableAmount: c.taxable, gstAmount: c.gst, lineTotal: c.total };
  });
  const sum = (k) => money(amounts.reduce((s, a) => s + a[k], 0));
  return {
    amounts,
    totals: {
      itemCount: lines.length,
      totalQuantity: lines.reduce((s, l) => s + l.quantity, 0),
      subtotal: sum("grossAmount"),
      discountTotal: sum("discount"),
      taxableTotal: sum("taxableAmount"),
      gstTotal: sum("gstAmount"),
      deliveryCharge: money(charge),
      grandTotal: money(sum("lineTotal") + charge),
    },
  };
};

// ---------- bahar bhejne layak ----------
const userAttrs = ["id", "name", "email", "phone"];
const fullInclude = [
  { model: OrderItem, as: "items" },
  { model: OrderStatusHistory, as: "history", include: [{ model: User, as: "user", attributes: ["id", "name"] }] },
  { model: Shop, as: "shop", attributes: ["id", "name", "phone", "city"] },
  { model: User, as: "customer", attributes: userAttrs },
  { model: User, as: "canceller", attributes: ["id", "name"] },
  { model: User, as: "deliveryPartner", attributes: ["id", "name", "phone"] },
];

/** Agle status. Counter bill haath se aage nahi badhta (paisa poora hote hi khud poora hota hai): sirf radd */
const nextFor = (o) => NEXT_STATUS[o.fulfillment][o.status].filter((s) => o.channel !== "pos" || (s === "CANCELLED" && o.status === "PENDING"));
const canDiscount = (o) => o.channel !== "pos" && DISCOUNT_STATUSES.includes(o.status); // counter: chhoot bill banate waqt

const actionsFor = (actor, o) => {
  const manager = isManager(actor);
  const next = nextFor(o);
  return {
    next: manager && advanceDue(o) <= 0 ? next.filter((s) => s !== "CANCELLED") : [], // COD advance aane tak aage nahi
    cancel: money(o.amountPaid) <= 0 && (manager ? next.includes("CANCELLED") : o.customerId === actor.id && CUSTOMER_CANCEL.includes(o.status)),
    discount: manager && canDiscount(o),
  };
};

const serialize = (actor, o) => ({
  id: o.id,
  orderNumber: o.orderNumber,
  channel: o.channel,
  status: o.status,
  fulfillment: o.fulfillment,
  paymentMethod: o.paymentMethod,
  paymentStatus: o.paymentStatus,
  amountPaid: money(o.amountPaid),
  returnTotal: money(o.returnTotal), // wapas aaya maal
  amountDue: Math.max(0, money(o.grandTotal - o.returnTotal - o.amountPaid)),
  advanceAmount: money(o.advanceAmount), // COD: pehle online
  advanceDue: advanceDue(o),
  shop: o.shop ? { id: o.shop.id, name: o.shop.name, phone: o.shop.phone, city: o.shop.city } : null,
  customer: o.customer ? { id: o.customer.id, name: o.customer.name, email: o.customer.email, phone: o.customer.phone } : null,
  contactName: o.contactName,
  contactPhone: o.contactPhone,
  billingAddress: o.billingAddress,
  deliveryAddress: o.deliveryAddress,
  pickupAddress: o.pickupAddress,
  customerNote: o.customerNote,
  items: (o.items || [])
    .sort((a, b) => a.id - b.id)
    .map((i) => ({
      id: i.id,
      productId: i.productId,
      variantId: i.variantId,
      productName: i.productName,
      variantName: i.variantName,
      sku: i.sku,
      image: i.image,
      quantity: i.quantity,
      unitPrice: money(i.unitPrice),
      gstRate: Number(i.gstRate),
      taxInclusive: i.taxInclusive,
      grossAmount: money(i.grossAmount),
      discount: money(i.discount),
      taxableAmount: money(i.taxableAmount),
      gstAmount: money(i.gstAmount),
      lineTotal: money(i.lineTotal),
      batches: i.batches || [],
    })),
  totals: {
    itemCount: o.itemCount,
    totalQuantity: o.totalQuantity,
    subtotal: money(o.subtotal),
    discountTotal: money(o.discountTotal),
    taxableTotal: money(o.taxableTotal),
    gstTotal: money(o.gstTotal),
    deliveryCharge: money(o.deliveryCharge),
    grandTotal: money(o.grandTotal),
  },
  history: (o.history || [])
    .sort((a, b) => a.createdAt - b.createdAt || a.id - b.id)
    .map((h) => ({ id: h.id, fromStatus: h.fromStatus, toStatus: h.toStatus, note: h.note, by: h.user ? { id: h.user.id, name: h.user.name } : null, at: h.createdAt })),
  stockDeducted: o.stockDeducted,
  cancelReason: o.cancelReason,
  cancelledBy: o.canceller ? { id: o.canceller.id, name: o.canceller.name } : null,
  deliveryPartner: o.deliveryPartner ? { id: o.deliveryPartner.id, name: o.deliveryPartner.name, phone: o.deliveryPartner.phone } : null,
  assignedAt: o.assignedAt,
  cancelledAt: o.cancelledAt,
  deliveredAt: o.deliveredAt,
  createdAt: o.createdAt,
  updatedAt: o.updatedAt,
  actions: actionsFor(actor, o),
});

export const getOrder = async (actor, id) => {
  const where = accessWhere(actor);
  if (!where) throw notFound();
  const order = await Order.findOne({ where: { ...where, id }, include: fullInclude });
  if (!order) throw notFound();
  return serialize(actor, order);
};

// ---------- checkout ----------
const shopAddress = (shop) => ({ name: shop.name, phone: shop.phone, address: shop.address, city: shop.city, state: shop.state, pincode: shop.pincode });

/** Checkout form bharne mein madad: pichhle order ke pate (warna profile), shop ka pickup pata, delivery charge */
export const getCheckoutInfo = async (actor, { shopId: rawShopId }) => {
  const shopId = await resolveShoppingShop(actor, rawShopId);
  const [shop, last] = await Promise.all([
    Shop.findByPk(shopId),
    Order.findOne({ where: { customerId: actor.id }, order: [["createdAt", "DESC"]], attributes: ["billingAddress", "deliveryAddress"] }),
  ]);
  const contact = { name: actor.name || "", phone: actor.phone || "" };
  const saved = await CustomerAddress.findAll({ where: { userId: actor.id }, order: [["isDefault", "DESC"], ["updatedAt", "DESC"]], limit: 10 });
  const addresses = saved.map((x) => ({ id: x.id, label: x.label, name: x.name, phone: x.phone, address: x.address, landmark: x.landmark, city: x.city, state: x.state, pincode: x.pincode, isDefault: x.isDefault }));
  const fromBook = addresses[0] ? (({ id, label, isDefault, ...rest }) => rest)(addresses[0]) : null; // eslint-disable-line no-unused-vars
  return {
    shopId,
    addresses, // address book (checkout par chunne ke liye)
    pickupAddress: shopAddress(shop),
    deliveryCharge: deliveryCharge(),
    // Pehle default saved pata, warna pichhle order ka, warna naam / mobile
    billingAddress: fromBook || last?.billingAddress || contact,
    deliveryAddress: fromBook || last?.deliveryAddress || last?.billingAddress || contact,
  };
};

/** Status badla: order update + itihaas */
const logStatus = (order, toStatus, actor, note, transaction) =>
  OrderStatusHistory.create({ orderId: order.id, fromStatus: order.status, toStatus, note, changedBy: actor.id }, { transaction });

/**
 * Cart -> order (ek transaction):
 *   1. is customer + shop ki cart LOCK: ek saath do "Place order" -> doosra pehle ke khatam hone ka intezaar
 *   2. wahi requestId pehle aa chuka -> wahi order (naya nahi)
 *   3. cart pakki jaanch (khaali / band / stock) -> warna 409
 *   4. order + lines (daam/GST ki copy) + stock reserve (pack id ke kram mein: deadlock nahi) + itihaas
 *   5. cart khaali
 */
export const placeOrder = async (actor, data) => {
  const shopId = await resolveShoppingShop(actor, data.shopId);
  const result = await sequelize.transaction(async (transaction) => {
    await CartItem.findAll({ where: { userId: actor.id, shopId }, attributes: ["id"], lock: transaction.LOCK.UPDATE, transaction });

    const existing = await Order.findOne({ where: { customerId: actor.id, requestId: data.requestId }, attributes: ["id"], transaction });
    if (existing) return { id: existing.id, duplicate: true };

    // Shop ne ye tareeka (COD / online) chalu rakha hai? (Super Admin > shop > Payment methods)
    await assertCheckoutMethod(shopId, data.paymentMethod, transaction);
    const advancePercent = await codAdvanceFor(shopId, { paymentMethod: data.paymentMethod, fulfillment: data.fulfillment, percent: data.codAdvancePercent }, transaction);
    const cart = await assertCartReady(actor.id, shopId, { transaction });
    const shop = await Shop.findByPk(shopId, { transaction });
    const lines = cart.items;
    const charge = data.fulfillment === "delivery" ? deliveryCharge() : 0;
    const { amounts, totals } = calcOrder(lines, { charge });

    // Order number: id pehle (sequence), taaki ek hi insert mein AQ-00012
    const [{ id }] = await sequelize.query(`SELECT nextval(pg_get_serial_sequence('orders', 'id'))::int AS id`, { type: QueryTypes.SELECT, transaction });
    const contact = data.deliveryAddress || data.billingAddress;
    const order = await Order.create(
      {
        id,
        orderNumber: `AQ-${String(id).padStart(5, "0")}`,
        shopId,
        customerId: actor.id,
        requestId: data.requestId,
        fulfillment: data.fulfillment,
        paymentMethod: data.paymentMethod,
        contactName: contact.name,
        contactPhone: contact.phone,
        billingAddress: data.billingAddress,
        deliveryAddress: data.deliveryAddress,
        pickupAddress: data.fulfillment === "pickup" ? shopAddress(shop) : null,
        customerNote: data.note,
        advanceAmount: advanceFor(totals.grandTotal, advancePercent),
        ...totals,
      },
      { transaction }
    );
    await OrderItem.bulkCreate(
      lines.map((l, i) => ({
        orderId: order.id,
        productId: l.productId,
        variantId: l.variantId,
        productName: l.productName,
        variantName: l.variantName,
        sku: l.sku,
        unit: l.unit,
        image: l.image,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        gstRate: l.gstRate,
        taxInclusive: l.taxInclusive,
        ...amounts[i],
      })),
      { transaction }
    );

    for (const line of [...lines].sort((a, b) => a.variantId - b.variantId)) {
      try {
        await reserveStock({ shopId, variantId: line.variantId, quantity: line.quantity }, { transaction });
      } catch (err) {
        // Jaanch ke baad kisi aur ne le liya: usi cart line par dikhao
        if (err.code === "STOCK_INSUFFICIENT") err.details = { [`items.${line.id}`]: "low_stock" };
        throw err;
      }
    }

    await OrderStatusHistory.create({ orderId: order.id, fromStatus: null, toStatus: "PENDING", changedBy: actor.id }, { transaction });
    await CartItem.destroy({ where: { userId: actor.id, shopId }, transaction });
    await emitOrderPlaced({ order, actor }, { transaction }); // jaise notifications (shop ko naya order)
    return { id: order.id, duplicate: false };
  });
  return { order: await getOrder(actor, result.id), duplicate: result.duplicate };
};

// ---------- stock (inventory module ke functions) ----------
const stockLines = async (order, transaction) =>
  (await OrderItem.findAll({ where: { orderId: order.id }, transaction })).filter((i) => i.variantId).sort((a, b) => a.variantId - b.variantId);

const releaseReserved = async (order, transaction) => {
  for (const item of await stockLines(order, transaction)) {
    await releaseStock({ shopId: order.shopId, variantId: item.variantId, quantity: item.quantity }, { transaction });
  }
};

/** Maal shop se nikla: rakha hua -> bikri (stock ghata, itihaas mein "sale", order ka hawala) */
const deductStock = async (order, actor, transaction) => {
  for (const item of await stockLines(order, transaction)) {
    await releaseStock({ shopId: order.shopId, variantId: item.variantId, quantity: item.quantity }, { transaction });
    const { batches } = await applyStockMovement(
      {
        shopId: order.shopId,
        variantId: item.variantId,
        type: "remove",
        reason: "sale",
        quantity: item.quantity,
        note: order.orderNumber,
        referenceType: "order",
        referenceId: order.id,
        userId: actor.id,
      },
      { transaction }
    );
    await item.update({ batches: batches.filter((b) => b.batchId) }, { transaction }); // kaunsa batch gaya (FEFO)
  }
};

const cancelInside = async (order, actor, reason, transaction) => {
  if (money(order.amountPaid) > 0) {
    throw new AppError("Refund the payments before cancelling", 409, { code: "ORDER_PAID", params: { amount: money(order.amountPaid) } });
  }
  if (!order.stockDeducted) await releaseReserved(order, transaction);
  else if (order.channel === "pos") {
    // Counter bill (paisa aane se pehle radd): maal usi batch mein wapas
    await returnReferenceStock({ shopId: order.shopId, referenceType: "order", referenceId: order.id, reason: "sale_cancelled", note: order.orderNumber, userId: actor.id }, { transaction });
    await order.update({ stockDeducted: false }, { transaction });
  }
  const from = order.status;
  await logStatus(order, "CANCELLED", actor, reason, transaction);
  await order.update({ status: "CANCELLED", cancelledAt: new Date(), cancelReason: reason, cancelledBy: actor.id }, { transaction });
  await emitOrderStatusChange({ order, from, to: "CANCELLED", actor }, { transaction });
};

// ---------- status ----------
/** Shop: agla status (NEXT_STATUS ke niyam). Row lock: ek saath do click se stock do baar nahi. */
export const changeStatus = async (actor, id, { status, note }) => {
  if (!isManager(actor)) throw notFound();
  await sequelize.transaction(async (transaction) => {
    const order = await findAccessible(actor, id, { transaction, lock: true });
    const allowed = nextFor(order);
    if (!allowed.includes(status)) {
      throw new AppError("This status change is not allowed", 409, { code: "STATUS_CHANGE_NOT_ALLOWED", params: { from: order.status, to: status } });
    }
    if (status === "CANCELLED") return cancelInside(order, actor, note, transaction);
    const advance = advanceDue(order);
    if (advance > 0) throw new AppError("The advance for this cash on delivery order is not paid yet", 409, { code: "COD_ADVANCE_NOT_PAID", params: { amount: advance } });
    return applyStatus(order, status, actor, note, transaction);
  });
  return getOrder(actor, id);
};

/** Status lagao (shop / delivery partner dono isi se): maal nikla to stock bikri (ek baar), itihaas, event */
export const applyStatus = async (order, status, actor, note, transaction) => {
  const changes = { status };
  if (STOCK_OUT_STATUSES.includes(status) && !order.stockDeducted) {
    await deductStock(order, actor, transaction);
    changes.stockDeducted = true;
  }
  if (status === "DELIVERED") changes.deliveredAt = new Date();
  const from = order.status;
  await logStatus(order, status, actor, note, transaction);
  await order.update(changes, { transaction });
  await emitOrderStatusChange({ order, from, to: status, actor }, { transaction }); // jaise invoice (CONFIRMED), delivery (partner free)
};

// Delivery partner sirf ye kadam: READY -> nikla -> pahuncha (apne assign hue ghar delivery order)
const PARTNER_STEPS = { READY: "OUT_FOR_DELIVERY", OUT_FOR_DELIVERY: "DELIVERED" };

/** Delivery partner: apna order "nikla" / "pahuncha" (stock + itihaas wahi niyam). Row lock. */
// Delivery module ki transaction ke andar bhi chalta hai ({ transaction } diya -> wahi; order wapas nahi, bas badlaav)
export const deliveryStatusChange = async (actor, id, { status, note }, { transaction: outer } = {}) => {
  const run = async (transaction) => {
    const order = await Order.findOne({ where: { id, deliveryPartnerId: actor.id, fulfillment: "delivery" }, transaction, lock: transaction.LOCK.UPDATE });
    if (!order) throw notFound();
    if (PARTNER_STEPS[order.status] !== status) {
      throw new AppError("This status change is not allowed", 409, { code: "STATUS_CHANGE_NOT_ALLOWED", params: { from: order.status, to: status } });
    }
    await applyStatus(order, status, actor, note, transaction);
  };
  if (outer) return run(outer);
  await sequelize.transaction(run);
  return getOrder(actor, id);
};

/**
 * Delivery fail (partner, delivery module ki transaction mein): maal dukaan lauta.
 * OUT_FOR_DELIVERY -> READY; bika hua stock wapas (add "delivery_failed") aur phir se rakha (reserve),
 * taaki dobara bheja ya cancel ho sake. Partner hat jaata hai (shop naya de). Itihaas + event wahi.
 */
export const deliveryFailedReturn = async (actor, id, { note }, { transaction }) => {
  const order = await Order.findOne({ where: { id, deliveryPartnerId: actor.id, fulfillment: "delivery" }, transaction, lock: transaction.LOCK.UPDATE });
  if (!order) throw notFound();
  if (order.status !== "OUT_FOR_DELIVERY") {
    throw new AppError("This status change is not allowed", 409, { code: "STATUS_CHANGE_NOT_ALLOWED", params: { from: order.status, to: "READY" } });
  }
  if (order.stockDeducted) {
    // Usi batch mein wapas. force: beech mein batch expire ho gaya ho tab bhi fail darj ho (dobara bhejna tab rukega)
    await returnReferenceStock({ shopId: order.shopId, referenceType: "order", referenceId: order.id, reason: "delivery_failed", note: order.orderNumber, userId: actor.id }, { transaction });
    for (const item of await stockLines(order, transaction)) {
      await reserveStock({ shopId: order.shopId, variantId: item.variantId, quantity: item.quantity }, { transaction, force: true });
      await item.update({ batches: null }, { transaction });
    }
  }
  const from = order.status;
  await logStatus(order, "READY", actor, note, transaction);
  await order.update({ status: "READY", stockDeducted: false, deliveryPartnerId: null, assignedAt: null }, { transaction });
  await emitOrderStatusChange({ order, from, to: "READY", actor }, { transaction });
};

/** Cancel: customer apna (PENDING / CONFIRMED); shop READY tak. Rakha stock wapas. */
export const cancelOrder = async (actor, id, { reason }) => {
  await sequelize.transaction(async (transaction) => {
    const order = await findAccessible(actor, id, { transaction, lock: true });
    const allowed = isManager(actor)
      ? nextFor(order).includes("CANCELLED")
      : order.customerId === actor.id && CUSTOMER_CANCEL.includes(order.status);
    if (!allowed) throw new AppError("This order can no longer be cancelled", 409, { code: "ORDER_CANCEL_NOT_ALLOWED", params: { status: order.status } });
    await cancelInside(order, actor, reason, transaction);
  });
  return getOrder(actor, id);
};

/** Shop: poore order par discount (sirf PENDING: confirm par invoice banta hai), lines mein baant kar GST dobara */
export const setDiscount = async (actor, id, { discount }) => {
  if (!isManager(actor)) throw notFound();
  await sequelize.transaction(async (transaction) => {
    const order = await findAccessible(actor, id, { transaction, lock: true });
    if (!canDiscount(order)) {
      throw new AppError("Discount can only change before processing", 409, { code: "DISCOUNT_NOT_ALLOWED", params: { status: order.status } });
    }
    if (discount > money(order.subtotal)) {
      const err = new AppError("Discount is more than the order amount", 400, { code: "DISCOUNT_TOO_HIGH" });
      err.details = { discount: "DISCOUNT_TOO_HIGH" };
      throw err;
    }
    const items = await OrderItem.findAll({ where: { orderId: order.id }, order: [["id", "ASC"]], transaction });
    const lines = items.map((i) => ({ unitPrice: money(i.unitPrice), quantity: i.quantity, gstRate: i.gstRate, taxInclusive: i.taxInclusive }));
    const { amounts, totals } = calcOrder(lines, { discount, charge: money(order.deliveryCharge) });
    for (const [i, item] of items.entries()) await item.update(amounts[i], { transaction });
    await order.update(totals, { transaction });
  });
  return getOrder(actor, id);
};

// ---------- list ----------
const escapeLike = (text) => text.replace(/[%_\\]/g, "\\$&");

export const listOrders = async (actor, { search, status, fulfillment, paymentStatus, from, to, shopId, page = 1, limit = 20 }) => {
  const scope = accessWhere(actor);
  if (!scope) throw new AppError("You do not have permission to do this", 403, { code: "PERMISSION_DENIED" });
  const where = { ...scope };
  if (shopId && isPlatform(actor)) where.shopId = shopId;
  if (fulfillment) where.fulfillment = fulfillment;
  if (paymentStatus) where.paymentStatus = paymentStatus;
  const and = [];
  if (from) and.push(sequelize.where(sequelize.fn("DATE", sequelize.col("Order.created_at")), { [Op.gte]: from }));
  if (to) and.push(sequelize.where(sequelize.fn("DATE", sequelize.col("Order.created_at")), { [Op.lte]: to }));
  if (search) {
    const like = { [Op.iLike]: `%${escapeLike(search)}%` };
    and.push({ [Op.or]: [{ orderNumber: like }, { contactName: like }, { contactPhone: like }] });
  }
  if (and.length) where[Op.and] = and;

  // Har status ki ginti (tabs ke liye): baaki filters ke saath, status ke bina
  const countRows = await Order.findAll({ where, attributes: ["status", [sequelize.fn("COUNT", sequelize.col("id")), "count"]], group: ["status"], raw: true });
  const counts = Object.fromEntries(ORDER_STATUSES.map((s) => [s, 0]));
  for (const r of countRows) counts[r.status] = Number(r.count);

  const { rows, count } = await Order.findAndCountAll({
    where: status ? { ...where, status } : where,
    include: [
      { model: Shop, as: "shop", attributes: ["id", "name"] },
      { model: OrderItem, as: "items", attributes: ["id", "productName", "variantName", "quantity"], separate: true, order: [["id", "ASC"]] },
    ],
    order: [["createdAt", "DESC"], ["id", "DESC"]],
    limit,
    offset: (page - 1) * limit,
    distinct: true,
  });

  return {
    orders: rows.map((o) => ({
      id: o.id,
      orderNumber: o.orderNumber,
      channel: o.channel,
      status: o.status,
      fulfillment: o.fulfillment,
      paymentMethod: o.paymentMethod,
      paymentStatus: o.paymentStatus,
      amountPaid: money(o.amountPaid),
      shop: o.shop ? { id: o.shop.id, name: o.shop.name } : null,
      contactName: o.contactName,
      contactPhone: o.contactPhone,
      itemCount: o.itemCount,
      totalQuantity: o.totalQuantity,
      grandTotal: money(o.grandTotal),
      items: o.items.slice(0, 3).map((i) => ({ productName: i.productName, variantName: i.variantName, quantity: i.quantity })),
      createdAt: o.createdAt,
    })),
    counts,
    pagination: { page, limit, total: count, pages: Math.max(1, Math.ceil(count / limit)) },
  };
};
