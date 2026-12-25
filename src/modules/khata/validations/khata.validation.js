// Khata validators: (data) => { value, errors }
import { str, optionalId, isId, pageParams, parseAmount, parseDate, today, normalizePhone } from "../../../core/validation.js";
import { readReference } from "../../payments/validations/payment.validation.js";
import { ACCOUNT_STATUSES, BALANCE_FILTERS, ACCOUNT_SORTS, KHATA_PAYMENT_METHODS, LIMITS } from "../config/khata.options.js";

const REQUEST_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
const has = (data, f) => data[f] !== undefined;

const readText = (raw, field, { min = 0, max, required = false, requiredCode }, errors) => {
  const text = str(raw);
  if (!text) {
    if (required) errors[field] = requiredCode || "TEXT_REQUIRED";
    return null;
  }
  if (text.length < min || text.length > max) errors[field] = text.length > max ? "TEXT_TOO_LONG" : "TEXT_TOO_SHORT";
  return text;
};
const readDate = (raw, field, errors, { allowFuture = false } = {}) => {
  if (raw === undefined || raw === null || raw === "") return null;
  const d = parseDate(raw);
  if (!d || (!allowFuture && d > today())) errors[field] = "DATE_INVALID";
  return d;
};

/** Account (create: sab; update: sirf bheji gayi) */
const readAccount = (data, { partial }) => {
  const errors = {};
  const value = {};
  const want = (f) => !partial || has(data, f);
  if (want("name")) {
    value.name = str(data.name);
    if (value.name.length < 2 || value.name.length > 150) errors.name = value.name ? "NAME_INVALID" : "NAME_REQUIRED";
  }
  if (want("phone")) {
    const raw = str(data.phone);
    value.phone = raw ? normalizePhone(raw) : null;
    if (raw && !value.phone) errors.phone = "PHONE_INVALID";
  }
  if (want("village")) value.village = readText(data.village, "village", { max: 100 }, errors);
  if (want("address")) value.address = readText(data.address, "address", { max: 255 }, errors);
  if (want("note")) value.note = readText(data.note, "note", { max: LIMITS.note }, errors);
  if (want("creditDays") && !(partial === false && (data.creditDays === undefined || data.creditDays === ""))) {
    const n = Number(data.creditDays);
    if (!Number.isInteger(n) || n < 0 || n > LIMITS.creditDays) errors.creditDays = "CREDIT_DAYS_INVALID";
    else value.creditDays = n;
  }
  if (partial && has(data, "status")) {
    if (!ACCOUNT_STATUSES.includes(data.status)) errors.status = "STATUS_INVALID";
    else value.status = data.status;
  }
  if (partial && !Object.keys(value).length && !Object.keys(errors).length) errors.body = "UPDATE_EMPTY";
  return { value, errors };
};

export const createAccountValidator = (data) => {
  const { value, errors } = readAccount(data, { partial: false });
  const shopId = optionalId(data.shopId);
  if (shopId !== null && !isId(shopId)) errors.shopId = "SHOP_INVALID";
  value.shopId = shopId;
  // Dropdown se chuna app customer (na ho to naam/mobile wala khata)
  const customerId = optionalId(data.customerId);
  if (customerId !== null && !isId(customerId)) errors.customerId = "CUSTOMER_INVALID";
  value.customerId = customerId;
  // Purana baaki: + = customer par udhar, - = customer ka advance
  if (data.openingBalance !== undefined && data.openingBalance !== "" && data.openingBalance !== null) {
    const n = parseAmount(data.openingBalance);
    if (n === null) errors.openingBalance = "AMOUNT_INVALID";
    else value.openingBalance = n;
  }
  value.openingDate = readDate(data.openingDate, "openingDate", errors);
  return { value, errors };
};

export const updateAccountValidator = (data) => readAccount(data, { partial: true });

/**
 * POST /accounts/:id/entries: { kind: udhar|payment|adjustment, amount, entryDate?, dueDate?, method?, transactionId?,
 *   direction? (adjustment: debit|credit), description?, note?, requestId }
 */
export const entryValidator = (data) => {
  const errors = {};
  const kind = str(data.kind);
  if (!["udhar", "payment", "adjustment"].includes(kind)) errors.kind = "ENTRY_KIND_INVALID";
  const amount = parseAmount(data.amount);
  if (amount === null || amount <= 0) errors.amount = "AMOUNT_INVALID";
  const entryDate = readDate(data.entryDate, "entryDate", errors) || today();
  const dueDate = kind === "udhar" || (kind === "adjustment" && data.direction === "debit") ? readDate(data.dueDate, "dueDate", errors, { allowFuture: true }) : null;

  let method = null;
  let transactionId = null;
  if (kind === "payment") {
    method = str(data.method).toUpperCase();
    if (!KHATA_PAYMENT_METHODS.includes(method)) errors.method = "PAYMENT_METHOD_INVALID";
    const ref = readReference(data.transactionId, method);
    if (ref.code) errors.transactionId = ref.code;
    transactionId = ref.value;
  }
  let direction = null;
  if (kind === "adjustment") {
    direction = str(data.direction);
    if (!["debit", "credit"].includes(direction)) errors.direction = "DIRECTION_INVALID";
  }
  const description = readText(data.description, "description", { min: 2, max: LIMITS.description, required: kind !== "payment", requiredCode: kind === "adjustment" ? "REASON_REQUIRED" : "DESCRIPTION_REQUIRED" }, errors);
  const note = readText(data.note, "note", { max: LIMITS.note }, errors);
  const requestId = str(data.requestId);
  if (!REQUEST_ID_RE.test(requestId)) errors.requestId = "REQUEST_ID_INVALID";
  return { value: { kind, amount, entryDate, dueDate, method, transactionId, direction, description, note, requestId }, errors };
};

/** POST /accounts/:id/pay-online: { amount? } (na ho to poora baaki) */
export const payOnlineValidator = (data) => {
  const errors = {};
  const given = data.amount !== undefined && data.amount !== null && data.amount !== "";
  const amount = given ? parseAmount(data.amount) : null;
  if (given && (amount === null || amount < 1)) errors.amount = "AMOUNT_INVALID"; // gateway: kam se kam 1 rupaya
  return { value: { amount }, errors };
};

export const reverseValidator = (data) => {
  const errors = {};
  const reason = readText(data.reason, "reason", { min: 3, max: LIMITS.note, required: true, requiredCode: "REASON_REQUIRED" }, errors);
  return { value: { reason }, errors };
};

export const listAccountsQuery = (data) => {
  const errors = {};
  const search = str(data.search);
  if (search.length > 100) errors.search = "SEARCH_TOO_LONG";
  const village = str(data.village);
  const status = str(data.status);
  if (status && !ACCOUNT_STATUSES.includes(status)) errors.status = "STATUS_INVALID";
  const filter = str(data.filter);
  if (filter && !BALANCE_FILTERS.includes(filter)) errors.filter = "FILTER_INVALID";
  const sort = str(data.sort) || "balance_desc";
  if (!ACCOUNT_SORTS.includes(sort)) errors.sort = "SORT_INVALID";
  const shopId = optionalId(data.shopId);
  if (shopId !== null && !isId(shopId)) errors.shopId = "SHOP_INVALID";
  const { page, limit } = pageParams(data);
  return { value: { search: search || null, village: village || null, status: status || null, filter: filter || null, sort, shopId, page, limit }, errors };
};

/** GET /customers: dropdown ki khoj */
export const customersQuery = (data) => {
  const errors = {};
  const search = str(data.search);
  if (search.length > 100) errors.search = "SEARCH_TOO_LONG";
  const shopId = optionalId(data.shopId);
  if (shopId !== null && !isId(shopId)) errors.shopId = "SHOP_INVALID";
  return { value: { search: search || null, shopId }, errors };
};

export const shopQuery = (data) => {
  const errors = {};
  const shopId = optionalId(data.shopId);
  if (shopId !== null && !isId(shopId)) errors.shopId = "SHOP_INVALID";
  return { value: { shopId }, errors };
};

/** Ledger / statement period */
export const periodQuery = (data) => {
  const errors = {};
  const from = readDate(data.from, "from", errors, { allowFuture: true });
  const to = readDate(data.to, "to", errors, { allowFuture: true });
  if (from && to && from > to) errors.to = "DATE_RANGE_INVALID";
  const { page, limit } = pageParams(data, { defaultLimit: 50, maxLimit: 200 });
  return { value: { from, to, page, limit, download: data.download === "1" }, errors };
};
