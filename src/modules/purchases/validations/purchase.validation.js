// Purchase validators: (data) => { value, errors }   errors = { field: "CODE" } / { "items.2.quantity": "CODE" }
import { str, optionalId, isId, pageParams, parseAmount, parseQuantity, parseDate, today } from "../../../core/validation.js";
import { readBatch } from "../../inventory/index.js";
import { todayInIndia } from "../../invoices/services/invoiceMath.js";
import { GST_RATES } from "../../products/config/product.options.js";
import { PO_STATUSES, PAYMENT_STATUSES, PAYMENT_METHODS, LIMITS } from "../config/purchase.options.js";

const has = (data, f) => data[f] !== undefined;

/** Tareekh: khaali -> fallback; aage ki nahi */
const readDate = (raw, field, errors, fallback = null) => {
  if (raw === undefined || raw === null || raw === "") return fallback;
  const d = parseDate(raw);
  if (!d || d > today()) errors[field] = "DATE_INVALID";
  return d;
};

const readText = (raw, field, max, errors) => {
  const text = str(raw);
  if (text.length > max) errors[field] = "TEXT_TOO_LONG";
  return text || null;
};

const readItems = (raw, errors) => {
  if (!Array.isArray(raw) || raw.length === 0) {
    errors.items = "ITEMS_REQUIRED";
    return [];
  }
  if (raw.length > LIMITS.items) {
    errors.items = "ITEMS_TOO_MANY";
    return [];
  }
  const seen = new Set();
  return raw.map((item, i) => {
    const it = item && typeof item === "object" ? item : {};
    const at = (field, code) => (errors[`items.${i}.${field}`] = code);
    const variantId = optionalId(it.variantId);
    if (!isId(variantId)) at("variantId", "VARIANT_INVALID");
    else if (seen.has(variantId)) at("variantId", "ITEM_DUPLICATE");
    else seen.add(variantId);

    const quantity = parseQuantity(it.quantity);
    if (quantity === null || quantity <= 0) at("quantity", "QUANTITY_INVALID");
    const unitPrice = parseAmount(it.unitPrice);
    if (unitPrice === null || unitPrice < 0) at("unitPrice", "PRICE_INVALID");
    const discount = it.discount === undefined || it.discount === "" || it.discount === null ? 0 : parseAmount(it.discount);
    if (discount === null || discount < 0) at("discount", "DISCOUNT_INVALID");
    else if (quantity && unitPrice !== null && discount > quantity * unitPrice) at("discount", "DISCOUNT_TOO_HIGH");
    const gstRate = it.gstRate === undefined || it.gstRate === "" ? 0 : Number(it.gstRate);
    if (!GST_RATES.includes(gstRate)) at("gstRate", "GST_RATE_INVALID");

    return { variantId, quantity, unitPrice, discount, gstRate };
  });
};

/** PO ki jaankari (create: sab; update: sirf bheji gayi) */
const readPurchase = (data, { partial }) => {
  const errors = {};
  const value = {};
  const want = (f) => !partial || has(data, f);

  if (want("supplierId")) {
    value.supplierId = optionalId(data.supplierId);
    if (!isId(value.supplierId)) errors.supplierId = value.supplierId === null ? "SUPPLIER_REQUIRED" : "SUPPLIER_INVALID";
  }
  if (want("purchaseDate")) value.purchaseDate = readDate(data.purchaseDate, "purchaseDate", errors, today());
  if (want("expectedDate")) {
    // Aane ki ummeed aage ki ho sakti hai
    value.expectedDate = data.expectedDate ? parseDate(data.expectedDate) : null;
    if (data.expectedDate && !value.expectedDate) errors.expectedDate = "DATE_INVALID";
  }
  if (want("supplierInvoiceNo")) value.supplierInvoiceNo = readText(data.supplierInvoiceNo, "supplierInvoiceNo", 50, errors);
  if (want("supplierInvoiceDate")) value.supplierInvoiceDate = readDate(data.supplierInvoiceDate, "supplierInvoiceDate", errors);
  if (want("notes")) value.notes = readText(data.notes, "notes", 2000, errors);
  if (want("items")) value.items = readItems(data.items, errors);

  if (partial && !Object.keys(value).length && !Object.keys(errors).length) errors.body = "UPDATE_EMPTY";
  return { value, errors };
};

export const createPurchaseValidator = (data) => {
  const { value, errors } = readPurchase(data, { partial: false });
  value.shopId = optionalId(data.shopId); // sirf platform admin ke liye
  if (value.shopId !== null && !isId(value.shopId)) errors.shopId = "SHOP_INVALID";
  // Seedha "ORDERED" bhi bana sakte hain (draft chhod kar)
  value.status = data.status === undefined ? "DRAFT" : data.status;
  if (!["DRAFT", "ORDERED"].includes(value.status)) errors.status = "STATUS_INVALID";
  return { value, errors };
};

export const updatePurchaseValidator = (data) => readPurchase(data, { partial: true });

/** Ek line ke batches: [{ batchNumber, mfgDate?, expiryDate?, sellingPrice?, quantity }]; jod = line ki maatra */
const readBatches = (raw, i, quantity, errors) => {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > 20) {
    errors[`items.${i}.batches`] = "BATCH_INVALID";
    return [];
  }
  const seen = new Set();
  const batches = raw.map((b, j) => {
    const own = {};
    const { purchasePrice, ...value } = readBatch(b && typeof b === "object" ? b : {}, own); // eslint-disable-line no-unused-vars -- kharid daam PO se
    value.quantity = parseQuantity(b?.quantity);
    if (!value.quantity) own.quantity = "QUANTITY_INVALID";
    if (value.expiryDate && value.expiryDate < todayInIndia()) own.expiryDate = "BATCH_ALREADY_EXPIRED"; // khatam maal lena nahi
    const key = (value.batchNumber || "").toLowerCase();
    if (key && seen.has(key)) own.batchNumber = "BATCH_DUPLICATE";
    seen.add(key);
    for (const [field, code] of Object.entries(own)) errors[`items.${i}.batches.${j}.${field}`] = code;
    return value;
  });
  const total = Math.round(batches.reduce((s, b) => s + (b.quantity || 0), 0) * 1000) / 1000;
  if (batches.length && quantity !== null && total !== quantity) errors[`items.${i}.quantity`] = "BATCH_TOTAL_MISMATCH";
  return batches;
};

/** Maal aaya: har line ka aaj ka maatra (0 = is baar nahi) + marzi se batches */
export const receiveValidator = (data) => {
  const errors = {};
  const receivedDate = readDate(data.receivedDate, "receivedDate", errors, today());
  const supplierInvoiceNo = readText(data.supplierInvoiceNo, "supplierInvoiceNo", 50, errors);
  const note = readText(data.note, "note", 500, errors);
  let items = [];
  if (!Array.isArray(data.items) || data.items.length === 0) errors.items = "ITEMS_REQUIRED";
  else {
    items = data.items.map((raw, i) => {
      const it = raw && typeof raw === "object" ? raw : {};
      const itemId = optionalId(it.itemId);
      if (!isId(itemId)) errors[`items.${i}.itemId`] = "ITEM_INVALID";
      const quantity = parseQuantity(it.quantity === "" ? 0 : it.quantity);
      if (quantity === null) errors[`items.${i}.quantity`] = "QUANTITY_INVALID";
      return { itemId, quantity, batches: quantity === 0 ? [] : readBatches(it.batches, i, quantity, errors) };
    });
    const ids = items.map((it) => it.itemId);
    ids.forEach((id, i) => {
      if (isId(id) && ids.indexOf(id) !== i) errors[`items.${i}.itemId`] = "ITEM_DUPLICATE"; // ek line ek hi baar (kai batch -> batches)
    });
    if (!errors.items && !Object.keys(errors).length && items.every((i) => i.quantity === 0)) errors.items = "NOTHING_TO_RECEIVE";
  }
  // Poori list (0 wali bhi): galti ka "items.<i>" form ki row se mile; service 0 wali chhod deta hai
  return { value: { receivedDate, supplierInvoiceNo, note, items }, errors };
};

export const paymentValidator = (data) => {
  const errors = {};
  const amount = parseAmount(data.amount);
  if (amount === null || amount <= 0) errors.amount = "AMOUNT_INVALID";
  const paymentDate = readDate(data.paymentDate, "paymentDate", errors, today());
  const method = data.method || "cash";
  if (!PAYMENT_METHODS.includes(method)) errors.method = "PAYMENT_METHOD_INVALID";
  return {
    value: { amount, paymentDate, method, reference: readText(data.reference, "reference", 100, errors), note: readText(data.note, "note", 500, errors) },
    errors,
  };
};

export const cancelValidator = (data) => {
  const errors = {};
  return { value: { reason: readText(data.reason, "reason", 300, errors) }, errors };
};

export const listPurchasesQueryValidator = (query) => {
  const errors = {};
  const status = str(query.status);
  const paymentStatus = str(query.paymentStatus);
  const supplierId = optionalId(query.supplierId);
  const shopId = optionalId(query.shopId);
  const from = str(query.from) ? parseDate(query.from) : null;
  const to = str(query.to) ? parseDate(query.to) : null;
  if (status && !PO_STATUSES.includes(status)) errors.status = "STATUS_INVALID";
  if (paymentStatus && !PAYMENT_STATUSES.includes(paymentStatus)) errors.paymentStatus = "STATUS_INVALID";
  if (supplierId !== null && !isId(supplierId)) errors.supplierId = "SUPPLIER_INVALID";
  if (shopId !== null && !isId(shopId)) errors.shopId = "SHOP_INVALID";
  if (str(query.from) && !from) errors.from = "DATE_INVALID";
  if (str(query.to) && !to) errors.to = "DATE_INVALID";
  if (from && to && from > to) errors.to = "DATE_RANGE_INVALID";
  return {
    value: {
      search: str(query.search).slice(0, 100) || undefined,
      status: status || undefined,
      paymentStatus: paymentStatus || undefined,
      supplierId,
      shopId,
      from,
      to,
      ...pageParams(query),
    },
    errors,
  };
};

/** Variant khojna (PO mein jodne ke liye) */
export const variantLookupValidator = (query) => {
  const errors = {};
  const shopId = optionalId(query.shopId);
  if (shopId !== null && !isId(shopId)) errors.shopId = "SHOP_INVALID";
  return { value: { shopId, search: str(query.search).slice(0, 100) || undefined }, errors };
};
