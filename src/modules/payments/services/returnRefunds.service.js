// Maal wapsi (returns module) ka paisa. Refund record wahi payments table mein (type refund, salesReturnId ke saath).
//   khata     -> method UDHAAR, turant SUCCESS (paisa haath nahi badalta, khate mein jama hota hai)
//   naqad/UPI -> PENDING; SUCCESS tabhi jab shop confirm kare (confirmReturnRefunds)
//   ONLINE    -> PENDING; SUCCESS tabhi jab gateway kahe (jawab / webhook / syncReturnRefunds)
import AppError from "../../../core/AppError.js";
import { Payment } from "../models/index.js";
import { Order } from "../../orders/index.js";
import { todayInIndia } from "../../invoices/services/invoiceMath.js";
import { REFERENCE_REQUIRED } from "../config/payment.options.js";
import { gatewayForShop } from "./shopPaymentConfig.js";
import { resolvePaymentAccount } from "./paymentAccounts.service.js";
import { emitPaymentSuccess, emitPaymentCompleted } from "./paymentEvents.js";
import { nextIdentity, refreshOrderPayment, sendGatewayRefund, settleGatewayRefund } from "./payment.service.js";

const money = (v) => Math.round(Number(v || 0) * 100) / 100;
const sum = (rows, pick) => money(rows.reduce((s, r) => s + pick(r), 0));
const fieldError = (status, code, path, params) => {
  const err = new AppError(code, status, { code, params });
  err.details = { [path]: code };
  return err;
};

/** Order ke SUCCESS payments + har ek mein se abhi kitna wapas ho sakta hai (chal rahe refund ghata kar) */
const openPayments = async (orderId, transaction) => {
  const rows = await Payment.findAll({ where: { orderId }, order: [["id", "ASC"]], transaction });
  const refunds = rows.filter((r) => r.type === "refund" && r.status !== "FAILED");
  const payments = rows
    .filter((r) => r.type === "payment" && r.status === "SUCCESS")
    .map((payment) => ({ payment, available: money(Number(payment.amount) - sum(refunds.filter((r) => r.refundOfId === payment.id), (r) => Number(r.amount))) }))
    .filter((p) => p.available > 0);
  return { payments, pending: sum(refunds.filter((r) => r.status === "PENDING"), (r) => Number(r.amount)) };
};

/**
 * Wapsi ke baad grahak ko kitna: pehle order ka baaki ghatta hai, jo zyada diya hua bache wahi wapas.
 *   khata: udhaar wala hissa (hamesha khate mein ghatta hai - udhaar ka naqad kabhi nahi)
 *   money: asli paisa (refund ya khata, shop chune);  online: isme se gateway se kitna ho sakta hai
 */
export const returnSettlement = async (order, returnTotal, transaction) => {
  const { payments, pending } = await openPayments(order.id, transaction);
  const excess = Math.max(0, money(Number(order.amountPaid) - pending - (Number(order.grandTotal) - returnTotal)));
  const available = (match) => sum(payments.filter((p) => match(p.payment.method)), (p) => p.available);
  const khata = Math.min(excess, available((m) => m === "UDHAAR"));
  return { refund: excess, khata: money(khata), money: money(excess - khata), online: available((m) => m === "ONLINE") };
};

/** Rakam ko payments mein baanto (refund kis payment ka) */
const allocate = (payments, amount) => {
  let left = money(amount);
  const parts = [];
  for (const { payment, available } of payments) {
    if (left <= 0) break;
    const take = Math.min(left, available);
    parts.push({ payment, amount: money(take) });
    left = money(left - take);
  }
  if (left > 0) throw fieldError(409, "REFUND_EXCEEDS_PAYMENT", "method", { available: money(amount - left) });
  return parts;
};

/**
 * Refund records (order pehle se LOCK, order.returnTotal lag chuka ho).
 *   khata: udhaar wala hissa;  money + settlement "khata" | "refund" (method CASH / UPI / CARD / BANK_TRANSFER / ONLINE)
 */
export const createReturnRefunds = async (actor, { order, salesReturn, khata = 0, money: cash = 0, settlement, method, accountId }, { transaction }) => {
  const toGateway = []; // in ONLINE refunds ko commit ke baad bhejna hai
  const add = async (part, values) => {
    const { id, number } = await nextIdentity("refund", transaction);
    const row = await Payment.create(
      {
        id,
        number,
        type: "refund",
        orderId: order.id,
        shopId: order.shopId,
        customerId: order.customerId,
        amount: part.amount,
        status: "PENDING",
        paymentDate: todayInIndia(),
        refundOfId: part.payment.id,
        salesReturnId: salesReturn.id,
        note: `Goods return ${salesReturn.number}`,
        recordedBy: actor.id,
        ...values,
      },
      { transaction }
    );
    if (row.method === "ONLINE") toGateway.push(id);
    if (row.status === "SUCCESS") {
      await emitPaymentSuccess({ payment: row, order, actor, creditToKhata: part.payment.method !== "UDHAAR" }, { transaction }); // khate mein jama
      await emitPaymentCompleted({ payment: row, order, actor }, { transaction });
    }
  };
  const inKhata = { method: "UDHAAR", status: "SUCCESS", completedAt: new Date() };
  const { payments } = await openPayments(order.id, transaction);
  const udhaar = payments.filter((p) => p.payment.method === "UDHAAR");
  const paid = payments.filter((p) => p.payment.method !== "UDHAAR");
  if (khata > 0) for (const part of allocate(udhaar, khata)) await add(part, inKhata);
  if (cash > 0) {
    if (settlement === "khata") for (const part of allocate(paid, cash)) await add(part, inKhata);
    else if (method === "ONLINE") {
      const gateway = await gatewayForShop(order.shopId, transaction);
      const online = paid.filter((p) => p.payment.method === "ONLINE");
      if (!gateway || online.some((p) => p.payment.gateway !== gateway.name)) throw fieldError(409, "ONLINE_REFUND_UNAVAILABLE", "method");
      for (const part of allocate(online, cash)) await add(part, { method: "ONLINE", gateway: gateway.name });
    } else {
      const account = await resolvePaymentAccount({ shopId: order.shopId, method, accountId }, transaction); // kis khate se gaya
      const manualFirst = [...paid].sort((a, b) => (a.payment.method === "ONLINE") - (b.payment.method === "ONLINE"));
      for (const part of allocate(manualFirst, cash)) await add(part, { method, accountId: account });
    }
  }
  await refreshOrderPayment(order.id, transaction);
  return toGateway;
};

/**
 * createReturnRefunds ke lautaye ONLINE refund gateway ko (transaction ke BAAHAR; sirf wahi ids - do request ek refund do baar na bhejein).
 * Galti par refund FAILED - wapsi bani rehti hai, dobara koshish ho sakti hai.
 */
export const sendReturnRefunds = async (refundIds) => {
  const rows = await Payment.findAll({ where: { id: refundIds }, include: [{ model: Payment, as: "refundOf" }], order: [["id", "ASC"]] });
  for (const row of rows) await sendGatewayRefund(row.id, { gatewayPaymentId: row.refundOf.transactionId, shopId: row.shopId });
};

/** Shop: haath ka refund de diya (SUCCESS) ya nahi diya (FAILED). Order pehle se LOCK. */
export const confirmReturnRefunds = async (actor, { order, salesReturnId, outcome, transactionId, paymentDate, note }, { transaction }) => {
  const rows = (await Payment.findAll({ where: { salesReturnId, type: "refund", status: "PENDING" }, order: [["id", "ASC"]], lock: transaction.LOCK.UPDATE, transaction })).filter((r) => r.method !== "ONLINE");
  if (!rows.length) throw new AppError("There is no refund waiting for confirmation", 409, { code: "REFUND_NOT_PENDING" });
  const success = outcome === "SUCCESS";
  if (success && REFERENCE_REQUIRED.includes(rows[0].method) && !transactionId) throw fieldError(400, "TRANSACTION_ID_REQUIRED", "transactionId");
  if (success && transactionId && (await Payment.findOne({ where: { type: "refund", method: rows[0].method, transactionId }, attributes: ["id"], transaction }))) {
    throw fieldError(409, "DUPLICATE_TRANSACTION", "transactionId");
  }
  for (const [i, row] of rows.entries()) {
    const text = [row.note, note, i > 0 && transactionId && `Ref ${transactionId}`].filter(Boolean).join(" | ").slice(0, 500);
    await row.update(
      success
        ? { status: "SUCCESS", transactionId: i === 0 ? transactionId : null, paymentDate: paymentDate || todayInIndia(), completedAt: new Date(), note: text, recordedBy: actor.id }
        : { status: "FAILED", failureReason: note || "Refund was not given", recordedBy: actor.id },
      { transaction }
    );
    if (success) {
      await emitPaymentSuccess({ payment: row, order, actor }, { transaction });
      await emitPaymentCompleted({ payment: row, order, actor }, { transaction });
    }
  }
  await refreshOrderPayment(order.id, transaction);
};

/** Gateway se poochho: PENDING online refund ka kya hua (webhook na aaya ho to) */
export const syncReturnRefunds = async (salesReturnId) => {
  const rows = await Payment.findAll({ where: { salesReturnId, method: "ONLINE", status: "PENDING" } });
  for (const row of rows) {
    const gateway = row.transactionId ? await gatewayForShop(row.shopId) : null;
    if (!gateway?.fetchRefund || gateway.name !== row.gateway) continue;
    const { status } = await gateway.fetchRefund(row.transactionId);
    if (status !== "PENDING") await settleGatewayRefund({ type: status === "SUCCESS" ? "refund.success" : "refund.failed", gatewayRefundId: row.transactionId, shopId: row.shopId });
  }
};

