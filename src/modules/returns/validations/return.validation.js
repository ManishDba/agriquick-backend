// Returns validators: (data) => { value, errors }
import { str, optionalId, isId, pageParams, parseAmount, parseQuantity, parseDate } from "../../../core/validation.js";
import { todayInIndia } from "../../invoices/services/invoiceMath.js";
import { SALES_REASONS, PURCHASE_REASONS, CONDITIONS, SETTLEMENTS, REFUND_METHODS, REFUND_STATUSES, LIMITS } from "../config/return.options.js";

const REQUEST_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
const REFERENCE_RE = /^[A-Za-z0-9][A-Za-z0-9_\-/.]{2,99}$/;

const id = (raw, field, code, errors, { required = false } = {}) => {
  const value = optionalId(raw);
  if ((required || value !== null) && !isId(value)) errors[field] = code;
  return value;
};
const text = (raw, field, max, errors) => {
  const value = str(raw);
  if (value.length > max) errors[field] = "TEXT_TOO_LONG";
  return value || null;
};
const requestId = (raw, errors) => {
  const value = str(raw);
  if (!REQUEST_ID_RE.test(value)) errors.requestId = "REQUEST_ID_INVALID"; // hamesha zaroori: dobara submit = wahi wapsi
  return value;
};

/** items: maatra 0 wali line chhodo; ek hi line + batch do baar nahi */
const readItems = (raw, read, errors) => {
  if (!Array.isArray(raw) || raw.length > LIMITS.items) {
    errors.items = "RETURN_ITEMS_REQUIRED";
    return [];
  }
  const items = raw.map((x, i) => {
    const row = x && typeof x === "object" ? x : {};
    const quantity = parseQuantity(row.quantity);
    if (quantity === null || quantity <= 0) errors[`items.${i}.quantity`] = "QUANTITY_INVALID";
    return { quantity, ...read(row, i) };
  });
  if (!items.length) errors.items = "RETURN_ITEMS_REQUIRED";
  const keys = items.map((x) => `${x.orderItemId ?? x.receiptItemId}:${x.batchId}`);
  if (new Set(keys).size !== keys.length) errors.items = "RETURN_ITEM_DUPLICATE";
  return items;
};
const readReason = (row, i, list, errors) => {
  const reason = str(row.reason);
  if (!list.includes(reason)) errors[`items.${i}.reason`] = "RETURN_REASON_REQUIRED";
  return reason;
};
/** "Other" chuna to note mein wajah likho */
const needNote = (items, note, errors) => {
  if (!note && items.some((x) => x.reason === "other")) errors.note = "RETURN_NOTE_REQUIRED";
};

const readMoney = (data, errors, { required }) => {
  const settlement = str(data.settlement) || null;
  if (settlement ? !SETTLEMENTS.includes(settlement) : required) errors.settlement = "SETTLEMENT_REQUIRED";
  const method = settlement === "refund" ? str(data.method).toUpperCase() || null : null;
  if (settlement === "refund" && !REFUND_METHODS.includes(method)) errors.method = "PAYMENT_METHOD_INVALID";
  return { settlement, method, accountId: method && method !== "ONLINE" ? id(data.accountId, "accountId", "ACCOUNT_INVALID", errors) : null };
};

/** POST /returns/sales */
export const salesReturnValidator = (data) => {
  const errors = {};
  const invoiceId = id(data.invoiceId, "invoiceId", "INVOICE_INVALID", errors, { required: true });
  const items = readItems(
    data.items,
    (row, i) => {
      const condition = str(row.condition);
      if (!CONDITIONS.includes(condition)) errors[`items.${i}.condition`] = "RETURN_CONDITION_REQUIRED";
      return { orderItemId: id(row.orderItemId, `items.${i}.orderItemId`, "RETURN_ITEM_INVALID", errors, { required: true }), batchId: id(row.batchId, `items.${i}.batchId`, "BATCH_NOT_FOUND", errors), reason: readReason(row, i, SALES_REASONS, errors), condition };
    },
    errors
  );
  const note = text(data.note, "note", LIMITS.note, errors);
  needNote(items, note, errors);
  const amount = (field) => {
    const v = parseAmount(data[field]);
    if (v === null || v < 0) errors[field] = "AMOUNT_INVALID";
    return v;
  };
  return { value: { invoiceId, items, note, expectedTotal: amount("expectedTotal"), expectedRefund: amount("expectedRefund"), ...readMoney(data, errors, { required: false }), requestId: requestId(data.requestId, errors) }, errors };
};

/** POST /returns/purchases */
export const purchaseReturnValidator = (data) => {
  const errors = {};
  const purchaseId = id(data.purchaseId, "purchaseId", "PURCHASE_INVALID", errors, { required: true });
  const items = readItems(
    data.items,
    (row, i) => ({ receiptItemId: id(row.receiptItemId, `items.${i}.receiptItemId`, "RETURN_ITEM_INVALID", errors, { required: true }), batchId: id(row.batchId, `items.${i}.batchId`, "BATCH_NOT_FOUND", errors), reason: readReason(row, i, PURCHASE_REASONS, errors) }),
    errors
  );
  const note = text(data.note, "note", LIMITS.note, errors);
  needNote(items, note, errors);
  return { value: { purchaseId, items, note, requestId: requestId(data.requestId, errors) }, errors };
};

/** POST /returns/sales/:id/refund (fail hua refund dobara) */
export const retryValidator = (data) => {
  const errors = {};
  return { value: readMoney(data, errors, { required: true }), errors };
};

/** POST /returns/sales/:id/refund/confirm: { outcome: SUCCESS | FAILED, transactionId?, paymentDate?, note? } */
export const confirmValidator = (data) => {
  const errors = {};
  const outcome = str(data.outcome).toUpperCase();
  if (!["SUCCESS", "FAILED"].includes(outcome)) errors.outcome = "OUTCOME_INVALID"; // saaf haan / na: khaali = pakka nahi
  const transactionId = str(data.transactionId) || null;
  if (transactionId && /^\d{13,19}$/.test(transactionId.replace(/[\s-]/g, ""))) errors.transactionId = "CARD_NUMBER_NOT_ALLOWED";
  else if (transactionId && !REFERENCE_RE.test(transactionId)) errors.transactionId = "TRANSACTION_ID_INVALID";
  const paymentDate = data.paymentDate ? parseDate(data.paymentDate) : null;
  if (data.paymentDate && (!paymentDate || paymentDate > todayInIndia())) errors.paymentDate = "DATE_INVALID";
  return { value: { outcome, transactionId, paymentDate, note: text(data.note, "note", 200, errors) }, errors };
};

/** GET list / sources */
const listBase = (data, errors) => {
  const search = str(data.search);
  if (search.length > 100) errors.search = "SEARCH_TOO_LONG";
  return { search: search || null, shopId: id(data.shopId, "shopId", "SHOP_INVALID", errors), ...pageParams(data) };
};
export const sourcesQuery = (data) => {
  const errors = {};
  return { value: listBase(data, errors), errors };
};
export const listQuery = (data) => {
  const errors = {};
  const value = listBase(data, errors);
  for (const field of ["from", "to"]) {
    value[field] = data[field] ? parseDate(data[field]) : null;
    if (data[field] && !value[field]) errors[field] = "DATE_INVALID";
  }
  value.orderId = id(data.orderId, "orderId", "ORDER_INVALID", errors);
  value.purchaseId = id(data.purchaseId, "purchaseId", "PURCHASE_INVALID", errors);
  value.refundStatus = str(data.refundStatus) || null;
  if (value.refundStatus && !REFUND_STATUSES.includes(value.refundStatus)) errors.refundStatus = "STATUS_INVALID";
  return { value, errors };
};
export const salesSourceQuery = (data) => {
  const errors = {};
  const value = { invoiceId: id(data.invoiceId, "invoiceId", "INVOICE_INVALID", errors), orderId: id(data.orderId, "orderId", "ORDER_INVALID", errors) };
  if (!value.invoiceId && !value.orderId) errors.invoiceId = "INVOICE_INVALID";
  return { value, errors };
};
export const settingsQuery = (data) => {
  const errors = {};
  return { value: { shopId: id(data.shopId, "shopId", "SHOP_INVALID", errors) }, errors };
};
/** PATCH /returns/settings: { shopId?, salesEnabled?, purchaseEnabled? } */
export const settingsValidator = (data) => {
  const errors = {};
  const value = { shopId: id(data.shopId, "shopId", "SHOP_INVALID", errors) };
  for (const field of ["salesEnabled", "purchaseEnabled"]) {
    if (data[field] === undefined) continue;
    if (typeof data[field] !== "boolean") errors[field] = "FIELD_INVALID";
    value[field] = data[field];
  }
  if (value.salesEnabled === undefined && value.purchaseEnabled === undefined) errors.salesEnabled ??= "FIELD_REQUIRED";
  return { value, errors };
};
