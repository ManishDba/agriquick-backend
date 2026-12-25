import { Op, QueryTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import AppError from "../../../core/AppError.js";
import crypto from "node:crypto";
import { Payment, PaymentAccount, PaymentWebhookEvent } from "../models/index.js";
import { logger } from "../../../core/logger.js";
import { resolvePaymentAccount, listActiveAccounts } from "./paymentAccounts.service.js";
import { Order } from "../../orders/index.js";
import { Shop } from "../../shops/index.js";
import { User, isPlatform } from "../../authentication/index.js";
import { todayInIndia } from "../../invoices/services/invoiceMath.js";
import { getGateway } from "./gateways/index.js";
import { gatewayForShop, checkoutOptionsForShop, assertCounterMethod, webhookGateways } from "./shopPaymentConfig.js";
import { advanceDue } from "../../orders/services/advance.js";
import { emitPaymentSuccess, emitPaymentCompleted, emitGatewayEvent } from "./paymentEvents.js";

// Kaun kya:
//   platform              -> sab
//   shop + payment.manage -> apni shop: payment darj, refund, sab dekhna
//   self (CUSTOMER)       -> apne orders: dekhna, online pay, receipt
// Order ka paymentStatus + amountPaid SIRF yahan (refreshOrderPayment) badalta hai:
//   net = SUCCESS payments - SUCCESS refunds
//   net >= total -> PAID | net > 0 -> PARTIALLY_PAID | refund hua aur net 0 -> REFUNDED
//   aakhri koshish fail -> FAILED | warna PENDING
// Har badlaav: order row LOCK (pehle order, phir payment: deadlock nahi).

const money = (v) => Math.round(Number(v || 0) * 100) / 100;
const notFound = () => new AppError("Payment not found", 404, { code: "PAYMENT_NOT_FOUND" });
const orderNotFound = () => new AppError("Order not found", 404, { code: "ORDER_NOT_FOUND" });
const fieldError = (status, code, path, params) => {
  const err = new AppError(code, status, { code, params });
  err.details = { [path]: code };
  return err;
};

const isManager = (actor) => isPlatform(actor) || (actor.role.scope === "shop" && actor.permissions.includes("payment.manage"));

/** Actor ke payments / orders ka where; null = kuch nahi */
const accessWhere = (actor) => {
  if (isPlatform(actor)) return {};
  if (actor.role.scope === "shop" && actor.permissions.includes("payment.view")) return { shopId: actor.shopId };
  if (actor.role.scope === "self") return { customerId: actor.id };
  return null;
};

const lockOrder = async (actor, orderId, transaction, { manage = false } = {}) => {
  const where = manage ? (isPlatform(actor) ? {} : { shopId: actor.shopId }) : accessWhere(actor);
  if (!where || (manage && !isManager(actor))) throw orderNotFound();
  const order = await Order.findOne({ where: { ...where, id: orderId }, lock: transaction.LOCK.UPDATE, transaction });
  if (!order) throw orderNotFound();
  return order;
};

const amountDue = (order) => Math.max(0, money(Number(order.grandTotal) - Number(order.returnTotal) - Number(order.amountPaid)));

/** Record number: id pehle (sequence) -> PAY-00012 / RFD-00003 ek hi insert mein */
export const nextIdentity = async (type, transaction) => {
  const [{ id }] = await sequelize.query(`SELECT nextval(pg_get_serial_sequence('payments', 'id'))::int AS id`, { type: QueryTypes.SELECT, transaction });
  return { id, number: `${type === "refund" ? "RFD" : "PAY"}-${String(id).padStart(5, "0")}` };
};

/** Order ka paymentStatus + amountPaid payments se dobara (order pehle se LOCK ho) */
export const refreshOrderPayment = async (orderId, transaction) => {
  const order = await Order.findByPk(orderId, { transaction });
  const rows = await Payment.findAll({ where: { orderId }, attributes: ["type", "status", "amount", "createdAt", "id"], order: [["createdAt", "ASC"], ["id", "ASC"]], transaction });
  const sum = (type) => money(rows.filter((r) => r.type === type && r.status === "SUCCESS").reduce((s, r) => s + Number(r.amount), 0));
  const paid = sum("payment");
  const refunded = sum("refund");
  const net = money(paid - refunded);
  const total = money(Number(order.grandTotal) - Number(order.returnTotal)); // wapas aaya maal ghata kar
  const lastAttempt = rows.filter((r) => r.type === "payment").at(-1);

  let paymentStatus = "PENDING";
  if (net > 0 && net + 0.001 >= total) paymentStatus = "PAID";
  else if (net > 0) paymentStatus = "PARTIALLY_PAID";
  else if (refunded > 0) paymentStatus = "REFUNDED";
  else if (lastAttempt?.status === "FAILED") paymentStatus = "FAILED";
  await order.update({ paymentStatus, amountPaid: net }, { transaction });
  return order;
};

// ---------- bahar bhejne layak ----------
const include = [
  { model: Order, as: "order", attributes: ["id", "orderNumber", "grandTotal", "status"] },
  { model: Shop, as: "shop", attributes: ["id", "name"] },
  { model: User, as: "customer", attributes: ["id", "name", "email", "phone"] },
  { model: User, as: "recorder", attributes: ["id", "name"] },
  { model: Payment, as: "refundOf", attributes: ["id", "number", "method", "transactionId"] },
  { model: Payment, as: "refunds", attributes: ["id", "amount", "status"] },
  { model: PaymentAccount, as: "account", attributes: ["id", "label", "type", "upiId", "accountNumber"] },
];
// List: hasMany (refunds) ke bina, warna LIMIT galat rows par lagta
const listInclude = include.filter((i) => i.as !== "refunds");

export const serialize = (p) => {
  const withRefunds = Array.isArray(p.refunds); // list mein refunds load nahi hote
  const refunded = money((p.refunds || []).filter((r) => r.status !== "FAILED").reduce((s, r) => s + Number(r.amount), 0));
  return {
    id: p.id,
    number: p.number,
    type: p.type,
    method: p.method,
    amount: money(p.amount),
    status: p.status,
    transactionId: p.transactionId,
    paymentDate: p.paymentDate,
    gateway: p.gateway,
    gatewayOrderId: p.gatewayOrderId,
    failureReason: p.failureReason,
    note: p.note,
    salesReturnId: p.salesReturnId, // maal wapsi ka refund
    account: p.account ? { id: p.account.id, label: p.account.label, type: p.account.type, upiId: p.account.upiId, accountNumber: p.account.accountNumber ? `••••${String(p.account.accountNumber).slice(-4)}` : null } : null,
    order: p.order ? { id: p.order.id, orderNumber: p.order.orderNumber, grandTotal: money(p.order.grandTotal), status: p.order.status } : { id: p.orderId },
    shop: p.shop ? { id: p.shop.id, name: p.shop.name } : null,
    customer: p.customer ? { id: p.customer.id, name: p.customer.name, email: p.customer.email, phone: p.customer.phone } : null,
    recordedBy: p.recorder ? { id: p.recorder.id, name: p.recorder.name } : null,
    refundOf: p.refundOf ? { id: p.refundOf.id, number: p.refundOf.number, method: p.refundOf.method, transactionId: p.refundOf.transactionId } : null,
    refundedAmount: p.type === "payment" && withRefunds ? refunded : null, // SUCCESS + chal rahe refunds
    refundable: !withRefunds ? null : p.type === "payment" && p.status === "SUCCESS" ? money(Number(p.amount) - refunded) : 0,
    createdAt: p.createdAt,
    completedAt: p.completedAt,
  };
};

const loadPayment = (id, transaction) => Payment.findByPk(id, { include, transaction });

export const getPayment = async (actor, id) => {
  const where = accessWhere(actor);
  if (!where) throw notFound();
  const p = await Payment.findOne({ where: { ...where, id }, include });
  if (!p) throw notFound();
  return serialize(p);
};

// ---------- shop: payment darj karna (cash, UPI, card, bank, udhaar) ----------
/**
 * Poora ya aadha (partial). Baaki (due) se zyada nahi. Wahi requestId dobara -> wahi record;
 * wahi transaction ID (UPI ref / UTR) dobara -> DUPLICATE_TRANSACTION.
 */
export const recordPayment = async (actor, data, { transaction: outer } = {}) => {
  const run = async (transaction) => {
    const order = await lockOrder(actor, data.orderId, transaction, { manage: true });
    if (data.requestId) {
      const same = await Payment.findOne({ where: { orderId: order.id, requestId: data.requestId }, attributes: ["id"], transaction });
      if (same) return { id: same.id, duplicate: true };
    }
    if (order.status === "CANCELLED") throw new AppError("This order is cancelled", 409, { code: "ORDER_CANCELLED" });
    const due = amountDue(order);
    if (data.amount > due + 0.001) throw fieldError(409, "PAYMENT_EXCEEDS_DUE", "amount", { due });
    await assertCounterMethod(order.shopId, data.method, transaction); // shop ne ye tareeka band kiya ho to nahi
    const accountId = await resolvePaymentAccount({ shopId: order.shopId, method: data.method, accountId: data.accountId }, transaction); // kis khate mein aaya
    if (data.transactionId && (await Payment.findOne({ where: { type: "payment", method: data.method, transactionId: data.transactionId }, attributes: ["id"], transaction }))) {
      throw fieldError(409, "DUPLICATE_TRANSACTION", "transactionId");
    }

    const { id, number } = await nextIdentity("payment", transaction);
    const payment = await Payment.create(
      {
        id,
        number,
        type: "payment",
        orderId: order.id,
        shopId: order.shopId,
        customerId: order.customerId,
        method: data.method,
        accountId,
        amount: data.amount,
        status: "SUCCESS",
        transactionId: data.transactionId,
        paymentDate: data.paymentDate || todayInIndia(),
        note: data.note,
        requestId: data.requestId,
        recordedBy: actor.id,
        completedAt: new Date(),
      },
      { transaction }
    );
    await refreshOrderPayment(order.id, transaction);
    await emitPaymentSuccess({ payment, order, actor }, { transaction }); // jaise khata (UDHAAR)
    await emitPaymentCompleted({ payment, order, actor }, { transaction }); // jaise notifications
    return { id, duplicate: false };
  };
  // Doosre module ki transaction (jaise counter bill: order + stock + payment ek saath)
  if (outer) return run(outer);
  const result = await sequelize.transaction(run);
  return { payment: serialize(await loadPayment(result.id)), duplicate: result.duplicate };
};

// ---------- online (gateway) ----------
/** Checkout ke liye shop ke tareeke (cod, online + gateway, UPI) - shop ki settings se */
export const getPaymentConfig = (shopId) => checkoutOptionsForShop(Number(shopId) || null);

/** Shop ka online gateway (apna Razorpay / .env) - band ho to galti */
export const requireGateway = async (shopId) => {
  const options = await checkoutOptionsForShop(shopId);
  const gateway = options.online.enabled ? await gatewayForShop(shopId) : null;
  if (!gateway) throw new AppError("Online payment is not available", 409, { code: "ONLINE_PAYMENT_DISABLED" });
  return gateway;
};

const checkoutFor = (gateway, payment, order, actor) => ({
  ...gateway.checkoutOptions({ gatewayOrderId: payment.gatewayOrderId, amount: money(payment.amount) }),
  paymentId: payment.id,
  description: `Order ${order.orderNumber}`,
  prefill: { name: order.contactName || actor.name || "", email: actor.email || "", contact: order.contactPhone || "" },
});

/**
 * Customer: online pay shuru. Baaki rakam (ya part "advance": COD ka pehla hissa) ka ek PENDING record + gateway order.
 * Pehle se PENDING (wahi rakam) ho to wahi (dobara click se naya record / gateway order nahi).
 * Gateway ko call transaction ke BAAHAR (network): fail ho to record FAILED.
 */
export const startOnlinePayment = async (actor, { orderId, part = "due" }) => {
  const shopOf = await Order.findByPk(orderId, { attributes: ["shopId"] });
  const gateway = await requireGateway(shopOf?.shopId ?? null);
  const prepared = await sequelize.transaction(async (transaction) => {
    const order = await lockOrder(actor, orderId, transaction);
    if (order.status === "CANCELLED") throw new AppError("This order is cancelled", 409, { code: "ORDER_CANCELLED" });
    const due = part === "advance" ? advanceDue(order) : amountDue(order);
    if (due <= 0) throw new AppError("Nothing is due on this order", 409, { code: "NOTHING_DUE" });

    const pending = await Payment.findOne({ where: { orderId: order.id, type: "payment", method: "ONLINE", status: "PENDING" }, transaction });
    if (pending && money(pending.amount) === due && pending.gateway === gateway.name && pending.gatewayOrderId) return { id: pending.id, reuse: true };
    if (pending) await pending.update({ status: "FAILED", failureReason: "Replaced by a new payment attempt" }, { transaction });

    const { id, number } = await nextIdentity("payment", transaction);
    await Payment.create(
      { id, number, type: "payment", orderId: order.id, shopId: order.shopId, customerId: order.customerId, method: "ONLINE", amount: due, status: "PENDING", paymentDate: todayInIndia(), gateway: gateway.name, recordedBy: actor.id },
      { transaction }
    );
    return { id, reuse: false };
  });

  const payment = await Payment.findByPk(prepared.id);
  const order = await Order.findByPk(payment.orderId);
  if (!prepared.reuse) {
    try {
      const { gatewayOrderId } = await gateway.createOrder({ amount: money(payment.amount), receipt: payment.number, notes: { orderNumber: order.orderNumber, paymentId: String(payment.id) } });
      await payment.update({ gatewayOrderId });
    } catch (err) {
      await sequelize.transaction(async (transaction) => {
        await Order.findByPk(order.id, { lock: transaction.LOCK.UPDATE, transaction });
        await payment.update({ status: "FAILED", failureReason: "Could not start the payment" }, { transaction });
        await refreshOrderPayment(order.id, transaction);
      });
      throw err;
    }
  }
  return { payment: serialize(await loadPayment(payment.id)), checkout: checkoutFor(gateway, payment, order, actor) };
};

/**
 * Gateway ne kaha "paisa aaya" (checkout verify ya webhook). Baar-baar aaye to bhi ek hi baar:
 * pehle se SUCCESS -> kuch nahi. FAILED tha (customer ne band kiya) par gateway ne capture kiya -> SUCCESS.
 */
const completeGatewayPayment = async ({ gatewayOrderId, gatewayPaymentId, amount, shopId = null }) =>
  sequelize.transaction(async (transaction) => {
    if (!gatewayOrderId) return null;
    const found = await Payment.findOne({ where: { gatewayOrderId, type: "payment", ...(shopId ? { shopId } : {}) }, attributes: ["id", "orderId"], transaction });
    if (!found) return null;
    const order = await Order.findByPk(found.orderId, { lock: transaction.LOCK.UPDATE, transaction });
    const payment = await Payment.findByPk(found.id, { lock: transaction.LOCK.UPDATE, transaction });
    if (payment.status === "SUCCESS") return payment.id; // duplicate callback
    if (amount !== undefined && Math.abs(money(amount) - money(payment.amount)) > 0.001) {
      await payment.update({ status: "FAILED", transactionId: gatewayPaymentId, failureReason: "Amount did not match" }, { transaction });
    } else {
      await payment.update({ status: "SUCCESS", transactionId: gatewayPaymentId, failureReason: null, completedAt: new Date() }, { transaction });
    }
    await refreshOrderPayment(payment.orderId, transaction);
    if (payment.status === "SUCCESS") await emitPaymentCompleted({ payment, order }, { transaction }); // jaise notifications
    return payment.id;
  });

/** Gateway / customer ne kaha "fail". Sirf PENDING -> FAILED (SUCCESS kabhi wapas nahi) */
const failGatewayPayment = async ({ gatewayOrderId, paymentId, reason, shopId = null }) =>
  sequelize.transaction(async (transaction) => {
    if (!paymentId && !gatewayOrderId) return null;
    const found = await Payment.findOne({ where: { ...(paymentId ? { id: paymentId } : { gatewayOrderId, type: "payment" }), ...(shopId ? { shopId } : {}) }, attributes: ["id", "orderId"], transaction });
    if (!found) return null;
    await Order.findByPk(found.orderId, { lock: transaction.LOCK.UPDATE, transaction });
    const payment = await Payment.findByPk(found.id, { lock: transaction.LOCK.UPDATE, transaction });
    if (payment.status !== "PENDING") return payment.id;
    await payment.update({ status: "FAILED", failureReason: reason || "Payment failed" }, { transaction });
    await refreshOrderPayment(payment.orderId, transaction);
    return payment.id;
  });

const findOwnOnline = async (actor, paymentId) => {
  const where = accessWhere(actor);
  const payment = where && (await Payment.findOne({ where: { ...where, id: paymentId, type: "payment", method: "ONLINE" } }));
  if (!payment) throw notFound();
  return payment;
};

/** Checkout ke baad customer ka browser: signature (gateway secret se) jaancho, phir SUCCESS */
export const verifyOnlinePayment = async (actor, { paymentId, gatewayOrderId, gatewayPaymentId, signature }) => {
  const payment = await findOwnOnline(actor, paymentId);
  const gateway = await requireGateway(payment.shopId);
  if (payment.gatewayOrderId !== gatewayOrderId || payment.gateway !== gateway.name || !gateway.verifyCheckout({ gatewayOrderId, gatewayPaymentId, signature })) {
    throw new AppError("Payment could not be verified", 400, { code: "PAYMENT_VERIFICATION_FAILED" });
  }
  await completeGatewayPayment({ gatewayOrderId, gatewayPaymentId });
  return getPayment(actor, paymentId);
};

/** Customer ne checkout band kiya / gateway ne mana kiya (browser se) */
export const reportOnlineFailure = async (actor, paymentId, { reason }) => {
  await findOwnOnline(actor, paymentId);
  await failGatewayPayment({ paymentId, reason: reason || "Payment was not completed" });
  return getPayment(actor, paymentId);
};

/** SIRF dev (mock gateway): "Pay" / "Fail" button jaise gateway ka page */
export const mockComplete = async (actor, { paymentId, outcome }) => {
  const gateway = getGateway();
  if (gateway?.name !== "mock") throw new AppError("Not found", 404, { code: "ROUTE_NOT_FOUND" });
  const payment = await findOwnOnline(actor, paymentId);
  if (outcome === "failure") return reportOnlineFailure(actor, paymentId, { reason: "Declined by bank (test)" });
  const { gatewayPaymentId, signature } = gateway.simulate(payment.gatewayOrderId);
  return verifyOnlinePayment(actor, { paymentId, gatewayOrderId: payment.gatewayOrderId, gatewayPaymentId, signature });
};

/**
 * payment.authorized: bank ne paisa rok liya, liya NAHI. Order PAID nahi karte (capture / payment.captured ka intezaar);
 * sirf pay_ id jod dete hain (pehchaan ke liye). SUCCESS / FAILED record ko nahi chhoote.
 */
const noteAuthorizedPayment = async ({ gatewayOrderId, gatewayPaymentId, shopId = null }) =>
  sequelize.transaction(async (transaction) => {
    if (!gatewayOrderId) return null;
    const payment = await Payment.findOne({ where: { gatewayOrderId, type: "payment", ...(shopId ? { shopId } : {}) }, lock: transaction.LOCK.UPDATE, transaction });
    if (!payment) return null;
    if (payment.status === "PENDING" && !payment.transactionId && gatewayPaymentId) await payment.update({ transactionId: gatewayPaymentId }, { transaction });
    return payment.id;
  });

/** Gateway ka refund nateeja (rfnd_ id se). Sirf PENDING refund badalta hai */
export const settleGatewayRefund = async ({ type, gatewayRefundId, shopId = null }) =>
  sequelize.transaction(async (transaction) => {
    if (!gatewayRefundId) return null;
    const found = await Payment.findOne({ where: { type: "refund", transactionId: gatewayRefundId, ...(shopId ? { shopId } : {}) }, attributes: ["id", "orderId"], transaction });
    if (!found) return null;
    const order = await Order.findByPk(found.orderId, { lock: transaction.LOCK.UPDATE, transaction });
    const refund = await Payment.findByPk(found.id, { lock: transaction.LOCK.UPDATE, transaction });
    if (refund.status !== "PENDING") return refund.id;
    await refund.update(type === "refund.success" ? { status: "SUCCESS", completedAt: new Date() } : { status: "FAILED", failureReason: "Refund failed at gateway" }, { transaction });
    await refreshOrderPayment(refund.orderId, transaction);
    if (refund.status === "SUCCESS") await emitPaymentCompleted({ payment: refund, order }, { transaction });
    return refund.id;
  });

/** Event ki pehchaan: Razorpay ka x-razorpay-event-id; na ho to body ka sha256 (wahi body = wahi event) */
const webhookEventId = (headers, rawBody) => {
  const header = headers["x-razorpay-event-id"];
  if (typeof header === "string" && /^[\w.:-]{1,100}$/.test(header)) return header;
  return `sha256:${crypto.createHash("sha256").update(rawBody).digest("hex")}`;
};

/**
 * Event ka record lo (pehli baar ya pichli baar FAILED / beech mein ruka). Pehle se PROCESSED / IGNORED -> null (duplicate).
 * Ek saath do delivery: unique (gateway, event_id) - doosri ko duplicate.
 */
const claimWebhookEvent = async (values) => {
  const where = { gateway: values.gateway, eventId: values.eventId };
  const existing = await PaymentWebhookEvent.findOne({ where });
  if (existing) {
    if (existing.status === "PROCESSED" || existing.status === "IGNORED") return { duplicate: existing };
    await existing.update({ attempts: existing.attempts + 1, status: "RECEIVED", error: null });
    return { row: existing };
  }
  try {
    return { row: await PaymentWebhookEvent.create(values) };
  } catch (err) {
    if (err.name === "SequelizeUniqueConstraintError") return { duplicate: await PaymentWebhookEvent.findOne({ where }) };
    throw err;
  }
};

/** Galti ka saaf sandesh (secret / payload kabhi nahi; lambai seemit) */
const safeError = (err) => String(err?.code || err?.name || "ERROR").slice(0, 60) + (err?.message ? `: ${String(err.message).slice(0, 200)}` : "");

/**
 * Gateway webhook (login nahi). Kram:
 *   1. signature (rawBody par HMAC SHA256, timing-safe) - .env ya kisi shop ka secret; galat -> 400, kuch save nahi
 *   2. event id se ek hi baar: pehle ho chuka -> 200 { duplicate: true }
 *   3. event chalao (har kaam apne DB transaction mein, idempotent): order PAID sirf captured / order.paid + sahi rakam par
 *   4. nateeja event table mein; galti -> FAILED + 500 (gateway dobara bhejega)
 * Anjaana event / record -> 200 IGNORED (gateway baar-baar na bheje).
 */
export const handleWebhook = async (gatewayName, rawBody, headers, body) => {
  const candidates = await webhookGateways(gatewayName);
  if (!candidates.length) throw new AppError("Not found", 404, { code: "ROUTE_NOT_FOUND" });
  const match = rawBody ? candidates.find((c) => c.gateway.verifyWebhook(rawBody, headers)) : null;
  if (!match) {
    logger.warn("Payment webhook rejected: invalid signature", { gateway: gatewayName, eventId: String(headers["x-razorpay-event-id"] || "").slice(0, 100) || undefined });
    throw new AppError("Invalid signature", 400, { code: "WEBHOOK_SIGNATURE_INVALID" });
  }
  const { gateway, shopId } = match;
  const event = gateway.parseEvent(body);
  const eventType = String(body?.event || "unknown").slice(0, 60);
  const claim = await claimWebhookEvent({
    gateway: gatewayName,
    eventId: webhookEventId(headers, rawBody),
    eventType,
    gatewayPaymentId: event.gatewayPaymentId || null,
    gatewayOrderId: event.gatewayOrderId || null,
    gatewayRefundId: event.gatewayRefundId || null,
    shopId,
  });
  if (claim.duplicate) return { received: true, duplicate: true, event: event.type };
  const row = claim.row;

  try {
    let paymentId = null;
    if (event.type === "payment.success") paymentId = await completeGatewayPayment({ ...event, shopId });
    else if (event.type === "payment.authorized") paymentId = await noteAuthorizedPayment({ ...event, shopId });
    else if (event.type === "payment.failed") paymentId = await failGatewayPayment({ gatewayOrderId: event.gatewayOrderId, reason: event.reason, shopId });
    else if (event.type === "refund.success" || event.type === "refund.failed") paymentId = await settleGatewayRefund({ ...event, shopId });

    // Order ka nahi: shayad doosre module ka (khata ka online payment)
    const elsewhere = event.type !== "ignored" && !paymentId && (await emitGatewayEvent({ ...event, shopId }));
    const handled = event.type !== "ignored" && (paymentId || elsewhere);
    // Record nahi mila: anjaana order, ya shop ke secret se doosri shop ka order (shop_mismatch)
    let result = event.type;
    if (event.type === "ignored") result = "unsupported_event";
    else if (!paymentId && !elsewhere) result = shopId && (await Payment.count({ where: { [Op.or]: [{ gatewayOrderId: event.gatewayOrderId || "-" }, { transactionId: event.gatewayRefundId || "-" }] } })) ? "shop_mismatch" : "record_not_found";
    await row.update({ status: handled ? "PROCESSED" : "IGNORED", result, paymentId, processedAt: new Date(), error: null });
    if (result === "shop_mismatch") logger.warn("Payment webhook ignored: event signed by another shop's secret", { eventId: row.eventId, eventType, shopId });
    return { received: true, event: event.type };
  } catch (err) {
    await row.update({ status: "FAILED", error: safeError(err), processedAt: new Date() }).catch(() => {});
    logger.error("Payment webhook processing failed", { eventId: row.eventId, eventType, gateway: gatewayName, error: safeError(err) });
    throw new AppError("Webhook could not be processed", 500, { code: "WEBHOOK_PROCESSING_FAILED" });
  }
};

/** Shop / admin: ek payment ka webhook itihaas (kab kya aaya, kya hua) */
export const webhookHistory = async (actor, paymentId) => {
  const where = accessWhere(actor);
  const payment = where && isManager(actor) && (await Payment.findOne({ where: { ...where, id: paymentId }, attributes: ["id", "transactionId", "gatewayOrderId"] }));
  if (!payment) throw notFound();
  const ors = [{ paymentId: payment.id }];
  if (payment.gatewayOrderId) ors.push({ gatewayOrderId: payment.gatewayOrderId });
  if (payment.transactionId) ors.push({ gatewayPaymentId: payment.transactionId }, { gatewayRefundId: payment.transactionId });
  const events = await PaymentWebhookEvent.findAll({
    where: { [Op.or]: ors },
    attributes: ["id", "eventId", "eventType", "status", "result", "attempts", "gatewayPaymentId", "gatewayRefundId", "createdAt", "processedAt"],
    order: [["createdAt", "ASC"]],
    limit: 100,
  });
  return events.map((e) => e.get({ plain: true }));
};

// ---------- refund ----------
/** PENDING online refund gateway ko bhejo (transaction ke BAAHAR) aur jawab darj karo. Galti -> refund FAILED, error lautata hai */
export const sendGatewayRefund = async (refundId, { gatewayPaymentId, shopId }) => {
  const refund = await Payment.findByPk(refundId);
  let outcome;
  let failure = null;
  try {
    const res = await (await gatewayForShop(shopId)).refund({ gatewayPaymentId, amount: money(refund.amount) });
    outcome = { transactionId: res.gatewayRefundId, status: res.status, ...(res.status === "SUCCESS" ? { completedAt: new Date() } : {}) };
  } catch (err) {
    outcome = { status: "FAILED", failureReason: "Gateway refund failed" };
    failure = err;
  }
  await sequelize.transaction(async (transaction) => {
    const order = await Order.findByPk(refund.orderId, { lock: transaction.LOCK.UPDATE, transaction });
    await refund.update(outcome, { transaction });
    await refreshOrderPayment(refund.orderId, transaction);
    if (refund.status === "SUCCESS") await emitPaymentCompleted({ payment: refund, order }, { transaction });
  });
  return failure;
};

/**
 * Shop: payment ka poora / kuch hissa wapas. Wapas ho chuke + chal rahe refunds se zyada nahi.
 * ONLINE: gateway refund (transaction ke baahar; fail -> refund FAILED). Baaki tareeke: shop ne haath se diya -> SUCCESS.
 */
export const refundPayment = async (actor, paymentId, { amount, reason, requestId }) => {
  const prepared = await sequelize.transaction(async (transaction) => {
    const scope = isPlatform(actor) ? {} : { shopId: actor.shopId };
    const found = isManager(actor) && (await Payment.findOne({ where: { ...scope, id: paymentId, type: "payment" }, attributes: ["id", "orderId"], transaction }));
    if (!found) throw notFound();
    await Order.findByPk(found.orderId, { lock: transaction.LOCK.UPDATE, transaction });
    const payment = await Payment.findByPk(found.id, { lock: transaction.LOCK.UPDATE, transaction });

    if (requestId) {
      const same = await Payment.findOne({ where: { orderId: payment.orderId, requestId }, attributes: ["id"], transaction });
      if (same) return { id: same.id, duplicate: true };
    }
    if (payment.status !== "SUCCESS") throw new AppError("Only successful payments can be refunded", 409, { code: "REFUND_NOT_ALLOWED" });
    const taken = money((await Payment.sum("amount", { where: { refundOfId: payment.id, status: { [Op.ne]: "FAILED" } }, transaction })) || 0);
    const available = money(Number(payment.amount) - taken);
    if (amount > available + 0.001) throw fieldError(409, "REFUND_EXCEEDS_PAYMENT", "amount", { available });

    const online = payment.method === "ONLINE";
    const shopGateway = online ? await gatewayForShop(payment.shopId, transaction) : null;
    if (online && (!shopGateway || shopGateway.name !== payment.gateway)) {
      throw new AppError("Online refund is not available right now", 409, { code: "ONLINE_REFUND_UNAVAILABLE" });
    }
    const { id, number } = await nextIdentity("refund", transaction);
    const refundRow = await Payment.create(
      {
        id,
        number,
        type: "refund",
        orderId: payment.orderId,
        shopId: payment.shopId,
        customerId: payment.customerId,
        method: payment.method,
        accountId: payment.accountId, // refund usi khate se
        amount,
        status: online ? "PENDING" : "SUCCESS",
        paymentDate: todayInIndia(),
        gateway: payment.gateway,
        refundOfId: payment.id,
        note: reason,
        requestId,
        recordedBy: actor.id,
        completedAt: online ? null : new Date(),
      },
      { transaction }
    );
    await refreshOrderPayment(payment.orderId, transaction);
    if (!online) {
      const order = await Order.findByPk(payment.orderId, { transaction });
      await emitPaymentSuccess({ payment: refundRow, order, actor }, { transaction }); // jaise khata: udhar wapas
      await emitPaymentCompleted({ payment: refundRow, order }, { transaction });
    }
    return { id, duplicate: false, online, gatewayPaymentId: payment.transactionId, shopId: payment.shopId };
  });

  if (prepared.online && !prepared.duplicate) {
    const failure = await sendGatewayRefund(prepared.id, prepared);
    if (failure) throw failure;
  }
  return { payment: serialize(await loadPayment(prepared.id)), duplicate: prepared.duplicate };
};

// ---------- order ke payments ----------
export const getOrderPayments = async (actor, orderId) => {
  const where = accessWhere(actor);
  const order = where && (await Order.findOne({ where: { ...where, id: orderId } }));
  if (!order) throw orderNotFound();
  const rows = await Payment.findAll({ where: { orderId }, include, order: [["createdAt", "ASC"], ["id", "ASC"]] });
  const due = amountDue(order);
  const open = order.status !== "CANCELLED" && due > 0;
  const shopOptions = await checkoutOptionsForShop(order.shopId);
  return {
    upi: shopOptions.upi, // grahak ko shop ka UPI (QR / ID)
    counterMethods: shopOptions.counterMethods, // shop par darj hone wale tareeke (form)
    // Staff ke form ke liye: shop ke chalu khate (kis khate mein aaya). Grahak ko nahi.
    accounts: isManager(actor)
      ? await listActiveAccounts(order.shopId)
      : [],
    order: {
      id: order.id,
      orderNumber: order.orderNumber,
      status: order.status,
      paymentMethod: order.paymentMethod,
      paymentStatus: order.paymentStatus,
      grandTotal: money(order.grandTotal),
      returnTotal: money(order.returnTotal),
      amountPaid: money(order.amountPaid),
      amountDue: due,
      advanceAmount: money(order.advanceAmount),
      advanceDue: advanceDue(order),
    },
    payments: rows.map(serialize),
    actions: {
      record: isManager(actor) && open,
      refund: isManager(actor),
      payOnline: open && shopOptions.online.enabled && (actor.role.scope === "self" ? order.customerId === actor.id : order.channel === "pos" && isManager(actor)),
    },
  };
};

// ---------- itihaas (list) + jod ----------
const escapeLike = (text) => text.replace(/[%_\\]/g, "\\$&");

export const listPayments = async (actor, { search, type, method, status, from, to, shopId, accountId, page = 1, limit = 20 }) => {
  const scope = accessWhere(actor);
  if (!scope) throw new AppError("You do not have permission to do this", 403, { code: "PERMISSION_DENIED" });
  const base = { ...scope };
  if (shopId && isPlatform(actor)) base.shopId = shopId;
  if (from || to) base.paymentDate = { ...(from ? { [Op.gte]: from } : {}), ...(to ? { [Op.lte]: to } : {}) };
  if (search) {
    const like = `%${escapeLike(search)}%`;
    base[Op.or] = [
      { number: { [Op.iLike]: like } },
      { transactionId: { [Op.iLike]: like } },
      { "$order.order_number$": { [Op.iLike]: like } },
      { "$order.contact_name$": { [Op.iLike]: like } },
    ];
  }
  const where = { ...base };
  if (type) where.type = type;
  if (method) where.method = method;
  if (status) where.status = status;
  if (accountId) where.accountId = accountId; // account-wise itihaas

  const searchInclude = [{ model: Order, as: "order", attributes: [] }];
  const [{ rows, count }, totals, outstanding] = await Promise.all([
    Payment.findAndCountAll({ where, include: listInclude, order: [["createdAt", "DESC"], ["id", "DESC"]], limit, offset: (page - 1) * limit, distinct: true, subQuery: false }),
    // Jod (search + tareekh + shop ke hisaab se; type/method/status filter ke bina: cards hamesha poore)
    Payment.findAll({
      where: base,
      include: searchInclude,
      attributes: ["type", "method", "status", [sequelize.fn("COUNT", sequelize.col("Payment.id")), "count"], [sequelize.fn("SUM", sequelize.col("Payment.amount")), "amount"]],
      group: ["Payment.type", "Payment.method", "Payment.status"], // orders ka bhi "status" hai
      raw: true,
    }),
    // Baaki rakam: chalu orders (cancel nahi) jinka poora paisa nahi aaya
    Order.findOne({
      where: { ...scope, ...(shopId && isPlatform(actor) ? { shopId } : {}), status: { [Op.ne]: "CANCELLED" }, paymentStatus: { [Op.ne]: "PAID" } },
      attributes: [[sequelize.fn("COALESCE", sequelize.fn("SUM", sequelize.literal(`"grand_total" - "return_total" - "amount_paid"`)), 0), "due"], [sequelize.fn("COUNT", sequelize.col("id")), "count"]],
      raw: true,
    }),
  ]);

  const pick = (fn) => totals.filter(fn).reduce((s, r) => ({ amount: money(s.amount + Number(r.amount)), count: s.count + Number(r.count) }), { amount: 0, count: 0 });
  const ok = (r) => r.type === "payment" && r.status === "SUCCESS";
  const byMethod = Object.fromEntries(["CASH", "UPI", "CARD", "ONLINE", "BANK_TRANSFER", "UDHAAR"].map((m) => [m, pick((r) => ok(r) && r.method === m).amount]));
  const collected = pick(ok);
  const refunded = pick((r) => r.type === "refund" && r.status === "SUCCESS");

  return {
    payments: rows.map(serialize),
    summary: {
      collected, // SUCCESS payments (udhaar samet)
      byMethod,
      refunded,
      failed: pick((r) => r.type === "payment" && r.status === "FAILED"),
      pending: pick((r) => r.status === "PENDING"),
      net: money(collected.amount - refunded.amount),
      outstanding: { amount: money(outstanding?.due), count: Number(outstanding?.count || 0) },
    },
    pagination: { page, limit, total: count, pages: Math.max(1, Math.ceil(count / limit)) },
  };
};
