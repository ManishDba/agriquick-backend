// POS validators: (data) => { value, errors }
import { str, optionalId, isId, parseAmount, normalizePhone } from "../../../core/validation.js";
import { MANUAL_METHODS } from "../../payments/config/payment.options.js";
import { readReference } from "../../payments/validations/payment.validation.js";
import { LIMITS } from "../config/pos.options.js";

const readShop = (raw, errors) => {
  const id = optionalId(raw);
  if (id !== null && !isId(id)) errors.shopId = "SHOP_INVALID";
  return id;
};

/** Barcode scanner kabhi Enter / space bhi bhejta hai: trim. Khud ka code (QR) bhi chalta hai: SKU */
const readCode = (raw) => str(raw).replace(/\s+/g, "");

export const shopQuery = (query) => {
  const errors = {};
  return { value: { shopId: readShop(query.shopId, errors) }, errors };
};

export const productsQuery = (query) => {
  const errors = {};
  return { value: { shopId: readShop(query.shopId, errors), search: str(query.search).slice(0, 100) || undefined }, errors };
};

export const lookupQuery = (query) => {
  const errors = {};
  const code = readCode(query.code);
  if (!code || code.length > 64) errors.code = "BARCODE_INVALID";
  return { value: { shopId: readShop(query.shopId, errors), code }, errors };
};

export const linkBarcodeValidator = (data) => {
  const errors = {};
  const barcode = readCode(data.barcode);
  if (!/^[0-9A-Za-z-]{4,64}$/.test(barcode)) errors.barcode = "BARCODE_INVALID";
  const variantId = optionalId(data.variantId);
  if (!isId(variantId)) errors.variantId = "VARIANT_INVALID";
  return { value: { shopId: readShop(data.shopId, errors), barcode, variantId }, errors };
};

const readLines = (raw, errors) => {
  if (!Array.isArray(raw) || !raw.length) {
    errors.items = "ITEMS_REQUIRED";
    return [];
  }
  if (raw.length > LIMITS.lines) {
    errors.items = "ITEMS_TOO_MANY";
    return [];
  }
  const seen = new Set();
  return raw.map((it, i) => {
    const variantId = optionalId(it?.variantId);
    const batchId = optionalId(it?.batchId);
    const quantity = Number(it?.quantity);
    if (!isId(variantId)) errors[`items.${i}.variantId`] = "VARIANT_INVALID";
    if (batchId !== null && !isId(batchId)) errors[`items.${i}.batchId`] = "BATCH_INVALID";
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > LIMITS.lineQuantity) errors[`items.${i}.quantity`] = "QUANTITY_INVALID";
    const key = `${variantId}:${batchId}`;
    if (seen.has(key)) errors[`items.${i}.variantId`] = "ITEM_DUPLICATE";
    seen.add(key);
    return { variantId, batchId, quantity };
  });
};

const readDiscount = (raw, errors) => {
  const discount = raw === undefined || raw === null || raw === "" ? 0 : parseAmount(raw);
  if (discount === null || discount < 0) errors.discount = "DISCOUNT_INVALID";
  return discount;
};

/** Bill ka hisaab (kuch save nahi): { items: [{ variantId, batchId?, quantity }], discount? } */
export const quoteValidator = (data) => {
  const errors = {};
  return { value: { shopId: readShop(data.shopId, errors), items: readLines(data.items, errors), discount: readDiscount(data.discount, errors) }, errors };
};

/**
 * Bill banao: quote wali cheezein + { requestId, expectedTotal, online?, payments: [{ method, amount, transactionId?, accountId? }],
 *   customer?: { khataAccountId? | name?, phone?, village? }, note? }
 */
export const saleValidator = (data) => {
  const { value, errors } = quoteValidator(data);
  value.requestId = str(data.requestId);
  if (!/^[A-Za-z0-9_-]{8,56}$/.test(value.requestId)) errors.requestId = "REQUEST_ID_INVALID"; // payments: requestId + "-p1"
  value.expectedTotal = parseAmount(data.expectedTotal);
  if (value.expectedTotal === null || value.expectedTotal < 0) errors.expectedTotal = "AMOUNT_INVALID";
  value.note = str(data.note) || null;
  if (value.note && value.note.length > LIMITS.note) errors.note = "TEXT_TOO_LONG";

  value.online = data.online === true;
  const payments = Array.isArray(data.payments) ? data.payments.slice(0, 5) : [];
  value.payments = payments.map((p, i) => {
    const method = str(p?.method).toUpperCase();
    if (!MANUAL_METHODS.includes(method)) errors[`payments.${i}.method`] = "PAYMENT_METHOD_INVALID";
    const amount = parseAmount(p?.amount);
    if (amount === null || amount <= 0) errors[`payments.${i}.amount`] = "AMOUNT_INVALID";
    const ref = readReference(p?.transactionId, method);
    if (ref.code) errors[`payments.${i}.transactionId`] = ref.code;
    const accountId = optionalId(p?.accountId);
    if (accountId !== null && !isId(accountId)) errors[`payments.${i}.accountId`] = "ACCOUNT_INVALID";
    return { method, amount, transactionId: ref.value, accountId };
  });
  if (value.online && value.payments.length) errors.payments = "PAYMENT_METHOD_INVALID"; // online: poora gateway se

  const c = data.customer && typeof data.customer === "object" ? data.customer : {};
  const khataAccountId = optionalId(c.khataAccountId);
  if (khataAccountId !== null && !isId(khataAccountId)) errors["customer.khataAccountId"] = "KHATA_INVALID";
  const name = str(c.name);
  if (name && (name.length < 2 || name.length > 150)) errors["customer.name"] = "NAME_INVALID";
  const rawPhone = str(c.phone);
  const phone = rawPhone ? normalizePhone(rawPhone) : null;
  if (rawPhone && !phone) errors["customer.phone"] = "PHONE_INVALID";
  const village = str(c.village).slice(0, 100) || null;
  // Udhaar bina pehchaan ke nahi: khata ya naam + mobile
  if (value.payments.some((p) => p.method === "UDHAAR") && !khataAccountId) {
    if (!name) errors["customer.name"] ??= "NAME_REQUIRED";
    if (!rawPhone) errors["customer.phone"] ??= "PHONE_REQUIRED";
  }
  value.customer = { khataAccountId, name: name || null, phone, village };
  return { value, errors };
};
