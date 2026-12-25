// Payment validators: (data) => { value, errors }
import { str, optionalId, isId, pageParams, parseAmount, parseDate, today } from "../../../core/validation.js";
import { COD_ADVANCE_OPTIONS } from "../services/shopPaymentConfig.js";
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
  const accountId = optionalId(data.accountId);
  if (accountId !== null && !isId(accountId)) errors.accountId = "ACCOUNT_INVALID";
  return { value: { orderId, method, amount, transactionId, paymentDate, note, accountId, requestId: readRequestId(data.requestId, errors) }, errors };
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
  const part = str(data.part) || "due"; // due: poora baaki; advance: COD ka pehla hissa
  if (!["due", "advance"].includes(part)) errors.part = "FIELD_INVALID";
  return { value: { orderId, part }, errors };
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
  const accountId = optionalId(data.accountId);
  if (accountId !== null && !isId(accountId)) errors.accountId = "ACCOUNT_INVALID";
  return { value: { accountId, search: search || null, type, method, status, from, to, shopId, page, limit }, errors };
};

// ---------- Super Admin: shop ke bhugtan ke tareeke ----------
const UPI_RE = /^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z]{2,64}$/;
const bool = (v, fallback) => (typeof v === "boolean" ? v : fallback);

/** PUT /payments/shops/:shopId/settings */
export const shopPaymentSettingsValidator = (data) => {
  const errors = {};
  const checkoutCod = bool(data.checkoutCod, true);
  const checkoutOnline = bool(data.checkoutOnline, true);
  if (!checkoutCod && !checkoutOnline) errors.checkoutCod = "CHECKOUT_METHOD_REQUIRED";
  const counterMethods = Array.isArray(data.counterMethods) ? [...new Set(data.counterMethods.map((m) => str(m).toUpperCase()))] : null;
  if (!counterMethods || !counterMethods.length) errors.counterMethods = "COUNTER_METHOD_REQUIRED";
  else if (counterMethods.some((m) => !MANUAL_METHODS.includes(m))) errors.counterMethods = "PAYMENT_METHOD_INVALID";
  const upiId = str(data.upiId) || null;
  if (upiId && !UPI_RE.test(upiId)) errors.upiId = "UPI_ID_INVALID";
  const upiName = str(data.upiName) || null;
  if (upiName && upiName.length > 100) errors.upiName = "FIELD_INVALID";
  const g = data.gateway && typeof data.gateway === "object" ? data.gateway : {};
  const provider = str(g.provider) || "inherit";
  if (!["inherit", "razorpay", "off"].includes(provider)) errors["gateway.provider"] = "PROVIDER_INVALID";
  const gateway = { provider, keyId: str(g.keyId) || null, keySecret: str(g.keySecret) || null, webhookSecret: str(g.webhookSecret) || null };
  return { value: { checkoutCod, checkoutOnline, counterMethods: counterMethods || [], upiId, upiName, gateway }, errors };
};

/** PATCH /payments/shops/:shopId/cod: { enabled, advancePercent? } - advancePercent: 0 | 25 | 50 | 75 (na ho to jo pehle tha) */
export const codValidator = (data) => {
  const errors = {};
  if (typeof data.enabled !== "boolean") errors.enabled = "FIELD_INVALID";
  if (data.advancePercent !== undefined && ![0, ...COD_ADVANCE_OPTIONS].includes(data.advancePercent)) errors.advancePercent = "COD_ADVANCE_INVALID";
  return { value: { enabled: data.enabled, advancePercent: data.advancePercent }, errors };
};

/** POST /payments/shops/:shopId/settings/test-gateway: { provider?, keyId?, keySecret?, webhookSecret? } */
export const shopGatewayTestValidator = (data) => {
  const errors = {};
  const provider = str(data.provider) || null;
  if (provider && !["inherit", "razorpay", "off"].includes(provider)) errors.provider = "PROVIDER_INVALID";
  return { value: { provider, keyId: str(data.keyId) || null, keySecret: str(data.keySecret) || null, webhookSecret: str(data.webhookSecret) || null }, errors };
};

// ---------- payment accounts (UPI / bank / cash counter) ----------
const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const readAccount = (data, { partial }) => {
  const errors = {};
  const value = {};
  const has = (f) => !partial || data[f] !== undefined;
  if (!partial) {
    value.type = str(data.type).toUpperCase();
    if (!["UPI", "BANK", "CASH"].includes(value.type)) errors.type = "ACCOUNT_TYPE_INVALID";
  }
  if (has("label")) {
    value.label = str(data.label);
    if (!value.label || value.label.length > 80) errors.label = "LABEL_INVALID";
  }
  if (has("upiId")) {
    value.upiId = str(data.upiId) || null;
    if (value.upiId && !UPI_RE.test(value.upiId)) errors.upiId = "UPI_ID_INVALID";
  }
  if (has("holderName")) {
    value.holderName = str(data.holderName) || null;
    if (value.holderName && value.holderName.length > 100) errors.holderName = "FIELD_INVALID";
  }
  if (has("bankName")) {
    value.bankName = str(data.bankName) || null;
    if (value.bankName && value.bankName.length > 100) errors.bankName = "FIELD_INVALID";
  }
  if (has("accountNumber")) {
    value.accountNumber = str(data.accountNumber).replace(/\s+/g, "") || null;
    if (value.accountNumber && !/^\d{6,20}$/.test(value.accountNumber)) errors.accountNumber = "ACCOUNT_NUMBER_INVALID";
  }
  if (has("ifsc")) {
    value.ifsc = str(data.ifsc).toUpperCase() || null;
    if (value.ifsc && !IFSC_RE.test(value.ifsc)) errors.ifsc = "IFSC_INVALID";
  }
  if (data.isDefault !== undefined) value.isDefault = data.isDefault === true;
  if (partial && data.status !== undefined) {
    value.status = data.status;
    if (!["active", "inactive"].includes(value.status)) errors.status = "STATUS_INVALID";
  }
  if (partial && !Object.keys(value).length) errors.body = "UPDATE_EMPTY";
  return { value, errors };
};
export const accountCreateValidator = (data) => readAccount(data, { partial: false });
export const accountUpdateValidator = (data) => readAccount(data, { partial: true });
export const accountsQuery = (data) => {
  const errors = {};
  const shopId = optionalId(data.shopId);
  if (shopId !== null && !isId(shopId)) errors.shopId = "SHOP_INVALID";
  const from = data.from ? parseDate(data.from) : null;
  if (data.from && !from) errors.from = "DATE_INVALID";
  const to = data.to ? parseDate(data.to) : null;
  if (data.to && !to) errors.to = "DATE_INVALID";
  return { value: { shopId, from, to }, errors };
};
