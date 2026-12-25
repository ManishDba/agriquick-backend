import sequelize from "../../../config/db.js";
import AppError from "../../../core/AppError.js";
import { KhataAccount, KhataEntry, KhataOnlinePayment } from "../models/index.js";
import { requireGateway } from "../../payments/index.js";
import { todayInIndia } from "../../invoices/services/invoiceMath.js";
import { getAccount } from "./khata.service.js";

// Grahak apna khata online chukaye (poora ya kuch hissa). Sirf APNA khata; gateway usi shop ka.
//   start -> gateway order -> checkout -> verify (browser) aur / ya webhook -> khata entry (credit), ek hi baar
// Lock ka kram hamesha: khata, phir payment.

const money = (v) => Math.round(Number(v || 0) * 100) / 100;
const notFound = () => new AppError("Payment not found", 404, { code: "PAYMENT_NOT_FOUND" });
const serialize = (p) => ({ id: p.id, accountId: p.accountId, amount: money(p.amount), status: p.status, transactionId: p.gatewayPaymentId, failureReason: p.failureReason, createdAt: p.createdAt, completedAt: p.completedAt });

export const startKhataPayment = async (actor, accountId, { amount: asked }) => {
  if (actor.role.scope !== "self") throw new AppError("You do not have permission to do this", 403, { code: "PERMISSION_DENIED" });
  const own = await KhataAccount.findOne({ where: { id: accountId, customerId: actor.id } });
  if (!own) throw new AppError("Khata account not found", 404, { code: "KHATA_NOT_FOUND" });
  const gateway = await requireGateway(own.shopId);

  const { payment, reuse } = await sequelize.transaction(async (transaction) => {
    await KhataAccount.findByPk(own.id, { lock: transaction.LOCK.UPDATE, transaction });
    const due = (await getAccount(actor, own.id)).balance.outstanding;
    if (due <= 0) throw new AppError("Nothing is due on this khata", 409, { code: "KHATA_NOTHING_DUE" });
    const amount = asked ?? due;
    if (amount > due + 0.001) {
      const err = new AppError("Amount is more than the due amount", 409, { code: "PAYMENT_EXCEEDS_DUE", params: { due } });
      err.details = { amount: "PAYMENT_EXCEEDS_DUE" };
      throw err;
    }
    // Dobara click: wahi rakam ki chalu koshish ho to wahi gateway order
    const pending = await KhataOnlinePayment.findOne({ where: { accountId: own.id, status: "PENDING" }, order: [["id", "DESC"]], transaction });
    if (pending?.gatewayOrderId && money(pending.amount) === amount && pending.gateway === gateway.name) return { payment: pending, reuse: true };
    if (pending) await pending.update({ status: "FAILED", failureReason: "Replaced by a new payment attempt" }, { transaction });
    return { payment: await KhataOnlinePayment.create({ accountId: own.id, shopId: own.shopId, customerId: actor.id, amount, gateway: gateway.name }, { transaction }), reuse: false };
  });

  if (!reuse) {
    try {
      const { gatewayOrderId } = await gateway.createOrder({ amount: money(payment.amount), receipt: `KHATA-${payment.id}`, notes: { khataAccountId: String(own.id), khataPaymentId: String(payment.id) } });
      await payment.update({ gatewayOrderId });
    } catch (err) {
      await payment.update({ status: "FAILED", failureReason: "Could not start the payment" });
      throw err;
    }
  }
  return {
    payment: serialize(payment),
    checkout: {
      ...gateway.checkoutOptions({ gatewayOrderId: payment.gatewayOrderId, amount: money(payment.amount) }),
      paymentId: payment.id,
      description: "Khata payment",
      prefill: { name: own.name || actor.name || "", email: actor.email || "", contact: own.phone || "" },
    },
  };
};

/** Record + uska khata LOCK karke kaam karo; record na mile to null */
const withLocked = (where, work) =>
  sequelize.transaction(async (transaction) => {
    const found = await KhataOnlinePayment.findOne({ where, attributes: ["id", "accountId"], transaction });
    if (!found) return null;
    await KhataAccount.findByPk(found.accountId, { lock: transaction.LOCK.UPDATE, transaction });
    const payment = await KhataOnlinePayment.findByPk(found.id, { lock: transaction.LOCK.UPDATE, transaction });
    await work(payment, transaction);
    return payment;
  });

/** Paisa aaya -> khata mein jama. Dobara callback: kuch nahi. FAILED tha par gateway ne paisa liya -> SUCCESS. */
const complete = ({ gatewayOrderId, gatewayPaymentId, amount, shopId = null }) =>
  withLocked({ gatewayOrderId, ...(shopId ? { shopId } : {}) }, async (payment, transaction) => {
    if (payment.status === "SUCCESS") return;
    if (amount !== undefined && Math.abs(money(amount) - money(payment.amount)) > 0.001) {
      await payment.update({ status: "FAILED", gatewayPaymentId, failureReason: "Amount did not match" }, { transaction });
      return;
    }
    const entry = await KhataEntry.create(
      {
        accountId: payment.accountId,
        shopId: payment.shopId,
        entryDate: todayInIndia(),
        type: "credit",
        kind: "payment",
        amount: payment.amount,
        method: "ONLINE",
        transactionId: gatewayPaymentId,
        description: "Paid online by customer",
        sourceKey: `online:${payment.id}`,
        createdBy: payment.customerId,
      },
      { transaction }
    );
    await payment.update({ status: "SUCCESS", gatewayPaymentId, failureReason: null, entryId: entry.id, completedAt: new Date() }, { transaction });
  });

const fail = (where, reason) =>
  withLocked(where, async (payment, transaction) => {
    if (payment.status === "PENDING") await payment.update({ status: "FAILED", failureReason: reason || "Payment failed" }, { transaction });
  });

const findOwn = async (actor, id) => {
  const payment = actor.role.scope === "self" && (await KhataOnlinePayment.findOne({ where: { id, customerId: actor.id } }));
  if (!payment) throw notFound();
  return payment;
};

export const verifyKhataPayment = async (actor, { paymentId, gatewayOrderId, gatewayPaymentId, signature }) => {
  const payment = await findOwn(actor, paymentId);
  const gateway = await requireGateway(payment.shopId);
  if (payment.gatewayOrderId !== gatewayOrderId || payment.gateway !== gateway.name || !gateway.verifyCheckout({ gatewayOrderId, gatewayPaymentId, signature })) {
    throw new AppError("Payment could not be verified", 400, { code: "PAYMENT_VERIFICATION_FAILED" });
  }
  return serialize(await complete({ gatewayOrderId, gatewayPaymentId }));
};

export const failKhataPayment = async (actor, id, { reason }) => {
  const payment = await findOwn(actor, id);
  return serialize(await fail({ id: payment.id }, reason || "Payment was not completed"));
};

/** SIRF dev (mock gateway) */
export const mockCompleteKhata = async (actor, { paymentId, outcome }) => {
  const payment = await findOwn(actor, paymentId);
  const gateway = await requireGateway(payment.shopId);
  if (gateway.name !== "mock") throw new AppError("Not found", 404, { code: "ROUTE_NOT_FOUND" });
  if (outcome === "failure") return failKhataPayment(actor, paymentId, { reason: "Declined by bank (test)" });
  return verifyKhataPayment(actor, { paymentId, gatewayOrderId: payment.gatewayOrderId, ...gateway.simulate(payment.gatewayOrderId) });
};

/** Payments ka webhook: order ka record na mila to yahan. Hamara tha -> true */
export const handleKhataGatewayEvent = async (event) => {
  if (!event.gatewayOrderId) return false;
  const where = { gatewayOrderId: event.gatewayOrderId, ...(event.shopId ? { shopId: event.shopId } : {}) };
  if (event.type === "payment.success") return Boolean(await complete(event));
  if (event.type === "payment.failed") return Boolean(await fail(where, event.reason));
  return false;
};
