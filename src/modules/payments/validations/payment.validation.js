// Payment validators: (data) => { value, errors }
import { str, optionalId, isId, pageParams, parseAmount, parseDate, today } from "../../../core/validation.js";
import { MANUAL_METHODS, PAYMENT_METHODS, REFERENCE_REQUIRED, RECORD_TYPES, RECORD_STATUSES, LIMITS } from "../config/payment.options.js";

const REQUEST_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
// Reference: akshar, ank, - _ / . (card number jaisa lamba ank-only kabhi nahi: 13-19 ank = galti)
const REFERENCE_RE = /^[A-Za-z0-9][A-Za-z0-9_\-/.]{2,99}$/;
const looksLikeCard = (v) => /^\d{13,19}$/.test(v.replace(/[\s-]/g, ""));

/**
 * Transaction / reference ID (payments + khata dono): card number jaisa kabhi nahi; UPI/CARD/BANK par zaroori.
 * Lautata hai { value, code } (code = galti ya null)
 */
export const readReference = (raw, method, { requiredFor = REFERENCE_REQUIRED } = {}) => {
  const value = str(raw);
  if (value && looksLikeCard(value)) return { value: null, code: "CARD_NUMBER_NOT_ALLOWED" };
  if (value && !REFERENCE_RE.test(value)) return { value: null, code: "TRANSACTION_ID_INVALID" };
  if (!value && requiredFor.includes(method)) return { value: null, code: "TRANSACTION_ID_REQUIRED" };
  return { value: value || null, code: null };
};

const readAmount = (raw, errors) => {
  const amount = parseAmount(raw);
  if (amount === null || amount <= 0) errors.amount = "AMOUNT_INVALID";
  return amount;
};
const readRequestId = (raw, errors) => {
  const requestId = str(raw);
  if (requestId && !REQUEST_ID_RE.test(requestId)) errors.requestId = "REQUEST_ID_INVALID";
  return requestId || null;
};
const readText = (raw, field, max, errors) => {
  const text = str(raw);
  if (text.length > max) errors[field] = "TEXT_TOO_LONG";
  return text || null;
};

/** POST /payments (shop): { orderId, method, amount, transactionId?, paymentDate?, note?, requestId? } */
export const recordValidator = (data) => {
  const errors = {};
  const orderId = optionalId(data.orderId);
  if (!isId(orderId)) errors.orderId = "ORDER_INVALID";
  const method = str(data.method).toUpperCase();
  if (!MANUAL_METHODS.includes(method)) errors.method = method === "ONLINE" ? "METHOD_ONLINE_ONLY_GATEWAY" : "PAYMENT_METHOD_INVALID";
  const amount = readAmount(data.amount, errors);

  const ref = readReference(data.transactionId, method); // card number kabhi save nahi
  if (ref.code) errors.transactionId = ref.code;
  const transactionId = ref.value;

  let paymentDate = null;
  if (data.paymentDate) {
    paymentDate = parseDate(data.paymentDate);
    if (!paymentDate || paymentDate > today()) errors.paymentDate = "DATE_INVALID";
  }
  const note = readText(data.note, "note", LIMITS.note, errors);
  return { value: { orderId, method, amount, transactionId, paymentDate, note, requestId: readRequestId(data.requestId, errors) }, errors };
};

/** POST /payments/:id/refund: { amount, reason?, requestId? } */
export const refundValidator = (data) => {
  const errors = {};
  const amount = readAmount(data.amount, errors);
  const reason = readText(data.reason, "reason", LIMITS.reason, errors);
  return { value: { amount, reason, requestId: readRequestId(data.requestId, errors) }, errors };
};

/** POST /payments/online: { orderId } */
export const onlineStartValidator = (data) => {
  const errors = {};
  const orderId = optionalId(data.orderId);
  if (!isId(orderId)) errors.orderId = "ORDER_INVALID";
  return { value: { orderId }, errors };
};

/** POST /payments/online/verify: gateway checkout ka jawab */
export const onlineVerifyValidator = (data) => {
  const errors = {};
  const paymentId = optionalId(data.paymentId);
  if (!isId(paymentId)) errors.paymentId = "PAYMENT_INVALID";
  const read = (field) => {
    const v = str(data[field]);
    if (!v || v.length > 200) errors[field] = "GATEWAY_RESPONSE_INVALID";
    return v;
  };
  return { value: { paymentId, gatewayOrderId: read("gatewayOrderId"), gatewayPaymentId: read("gatewayPaymentId"), signature: read("signature") }, errors };
};

/** POST /payments/:id/fail: { reason? } */
export const failValidator = (data) => {
  const errors = {};
  return { value: { reason: readText(data.reason, "reason", LIMITS.reason, errors) }, errors };
};

/** POST /payments/online/mock-complete (sirf dev): { paymentId, outcome } */
export const mockValidator = (data) => {
  const errors = {};
  const paymentId = optionalId(data.paymentId);
  if (!isId(paymentId)) errors.paymentId = "PAYMENT_INVALID";
  const outcome = str(data.outcome);
  if (!["success", "failure"].includes(outcome)) errors.outcome = "OUTCOME_INVALID";
  return { value: { paymentId, outcome }, errors };
};

/** GET /payments: khoj, type, method, status, tareekh, shop (platform) */
export const listQuery = (data) => {
  const errors = {};
  const search = str(data.search);
  if (search.length > 100) errors.search = "SEARCH_TOO_LONG";
  const pick = (field, list, code) => {
    const v = str(data[field]);
    if (v && !list.includes(v)) errors[field] = code;
    return v || null;
  };
  const type = pick("type", RECORD_TYPES, "TYPE_INVALID");
  const method = pick("method", PAYMENT_METHODS, "PAYMENT_METHOD_INVALID");
  const status = pick("status", RECORD_STATUSES, "STATUS_INVALID");
  const from = data.from ? parseDate(data.from) : null;
  if (data.from && !from) errors.from = "DATE_INVALID";
  const to = data.to ? parseDate(data.to) : null;
  if (data.to && !to) errors.to = "DATE_INVALID";
  const shopId = optionalId(data.shopId);
  if (shopId !== null && !isId(shopId)) errors.shopId = "SHOP_INVALID";
  const { page, limit } = pageParams(data);
  return { value: { search: search || null, type, method, status, from, to, shopId, page, limit }, errors };
};
