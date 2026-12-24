// Inventory validators: (data) => { value, errors }   errors = { field: "CODE" }
import { str, optionalId, isId, pageParams, parseAmount, parseQuantity, parseDate, today } from "../../../core/validation.js";
import { MOVEMENT_REASONS, MOVEMENT_TYPES, ALL_REASONS, STOCK_STATUSES, BATCH_STATUSES, MAX_QUANTITY } from "../config/inventory.options.js";

const STOCK_SORTS = ["name_asc", "available_asc", "available_desc"];

/** Platform admin ke liye shop (shop admin ki apne aap) */
const readShop = (raw, errors) => {
  const id = optionalId(raw);
  if (id !== null && !isId(id)) errors.shopId = "SHOP_INVALID";
  return id;
};

const has = (data, field) => data[field] !== undefined;
const readDate = (raw, field, errors) => {
  if (raw === undefined || raw === null || raw === "") return null;
  const date = parseDate(raw);
  if (!date) errors[field] = "DATE_INVALID";
  return date;
};
const readPrice = (raw, field, errors) => {
  if (raw === undefined || raw === null || raw === "") return null;
  const price = parseAmount(raw);
  if (price === null || price < 0) errors[field] = "PRICE_INVALID";
  return price;
};

/** Batch ki jaankari (yahan aur purchase receive dono): { batchNumber, mfgDate?, expiryDate?, purchasePrice?, sellingPrice? } */
export const readBatch = (data, errors, { partial = false } = {}) => {
  const value = {};
  if (!partial || has(data, "batchNumber")) {
    value.batchNumber = str(data.batchNumber);
    if (!value.batchNumber) errors.batchNumber = "BATCH_NUMBER_REQUIRED";
    else if (value.batchNumber.length > 50) errors.batchNumber = "BATCH_NUMBER_INVALID";
  }
  for (const field of ["mfgDate", "expiryDate"]) if (!partial || has(data, field)) value[field] = readDate(data[field], field, errors);
  if (value.mfgDate && value.mfgDate > today()) errors.mfgDate = "DATE_INVALID";
  if (value.mfgDate && value.expiryDate && value.expiryDate <= value.mfgDate) errors.expiryDate = "EXPIRY_BEFORE_MFG";
  for (const field of ["purchasePrice", "sellingPrice"]) if (!partial || has(data, field)) value[field] = readPrice(data[field], field, errors);
  if (value.sellingPrice === 0) errors.sellingPrice = "PRICE_INVALID";
  return value;
};

/** Naya batch: mode "existing" = jo stock pada hai usme se (kul wahi), "new" = naya maal (kul badhega) */
export const createBatchValidator = (data) => {
  const errors = {};
  const value = readBatch(data, errors);
  value.mode = str(data.mode) || "existing";
  if (!["existing", "new"].includes(value.mode)) errors.mode = "MODE_INVALID";
  value.quantity = parseQuantity(data.quantity, MAX_QUANTITY);
  if (!value.quantity) errors.quantity = "QUANTITY_INVALID";
  value.shopId = readShop(data.shopId, errors);
  return { value, errors };
};

/** Batch ki jaankari sudhaaro (maatra nahi: wo stock badlaav se) */
export const updateBatchValidator = (data) => {
  const errors = {};
  const value = readBatch(data, errors, { partial: true });
  if (!Object.keys(value).length && !Object.keys(errors).length) errors.body = "UPDATE_EMPTY";
  value.shopId = readShop(data.shopId, errors);
  return { value, errors };
};

export const listBatchesQueryValidator = (query) => {
  const errors = {};
  const status = str(query.status);
  const variantId = optionalId(query.variantId);
  if (status && !BATCH_STATUSES.includes(status) && status !== "expiring") errors.status = "FILTER_INVALID";
  if (variantId !== null && !isId(variantId)) errors.variantId = "VARIANT_INVALID";
  return {
    value: {
      shopId: readShop(query.shopId, errors),
      search: str(query.search).slice(0, 100) || undefined,
      status: status || undefined,
      variantId,
      includeEmpty: query.includeEmpty === "true",
      ...pageParams(query),
    },
    errors,
  };
};

/** Stock badlaav: add / remove / set (ginti) */
export const movementValidator = (data) => {
  const errors = {};
  const type = str(data.type);
  const reason = str(data.reason);
  if (!MOVEMENT_TYPES.includes(type)) errors.type = "MOVEMENT_TYPE_INVALID";
  else if (!MOVEMENT_REASONS[type].includes(reason)) errors.reason = "REASON_INVALID";

  // add/remove: 0 se zyada; set (ginti): 0 bhi chalega
  const quantity = parseQuantity(data.quantity, MAX_QUANTITY);
  if (quantity === null || (type !== "set" && quantity === 0)) errors.quantity = "QUANTITY_INVALID";

  const note = str(data.note);
  if (note.length > 500) errors.note = "NOTE_TOO_LONG";
  // "Other" wajah ho to note zaroori (baad mein samajh aaye)
  if (reason === "other" && !note) errors.note = "NOTE_REQUIRED";

  let movementDate = today();
  if (data.movementDate !== undefined && data.movementDate !== "") {
    movementDate = parseDate(data.movementDate);
    if (!movementDate || movementDate > today()) errors.movementDate = "DATE_INVALID";
  }

  // Batch (marzi): pehle se bana (batchId) ya naya (batch: {...}, sirf jodte waqt)
  const batchId = optionalId(data.batchId);
  if (batchId !== null && !isId(batchId)) errors.batchId = "BATCH_INVALID";
  const value = { type, reason, quantity, note: note || null, movementDate, shopId: readShop(data.shopId, errors), batchId };
  if (type === "add" && !batchId && data.batch && typeof data.batch === "object") {
    const own = {};
    value.batch = readBatch(data.batch, own);
    for (const [field, code] of Object.entries(own)) errors[`batch.${field}`] = code;
  }
  return { value, errors };
};

/** Ek pack ka minimum level (khaali = shop ki default) */
export const minStockValidator = (data) => {
  const errors = {};
  let minStock = null;
  if (data.minStock !== undefined && data.minStock !== null && data.minStock !== "") {
    minStock = parseQuantity(data.minStock, MAX_QUANTITY);
    if (minStock === null) errors.minStock = "MIN_STOCK_INVALID";
  }
  return { value: { minStock, shopId: readShop(data.shopId, errors) }, errors };
};

export const settingsValidator = (data) => {
  const errors = {};
  const value = { shopId: readShop(data.shopId, errors) };
  if (data.allowNegativeStock !== undefined) {
    if (typeof data.allowNegativeStock !== "boolean") errors.allowNegativeStock = "SETTING_INVALID";
    else value.allowNegativeStock = data.allowNegativeStock;
  }
  if (data.defaultMinStock !== undefined) {
    value.defaultMinStock = parseQuantity(data.defaultMinStock === "" ? 0 : data.defaultMinStock, MAX_QUANTITY);
    if (value.defaultMinStock === null) errors.defaultMinStock = "MIN_STOCK_INVALID";
  }
  if (Object.keys(value).length === 1 && !Object.keys(errors).length) errors.body = "UPDATE_EMPTY";
  return { value, errors };
};

/** Shop chunna (query): platform ke liye */
export const shopQueryValidator = (query) => {
  const errors = {};
  return { value: { shopId: readShop(query.shopId, errors) }, errors };
};

/** Stock list: khoj, category (subcategories samet), brand, haalat (in_stock/low/out), sort, pagination */
export const listStockQueryValidator = (query) => {
  const errors = {};
  const search = str(query.search).slice(0, 100);
  const stockStatus = str(query.stockStatus);
  const sort = str(query.sort) || "name_asc";
  const categoryId = optionalId(query.categoryId);
  const brandId = optionalId(query.brandId);
  if (categoryId !== null && !isId(categoryId)) errors.categoryId = "CATEGORY_INVALID";
  if (brandId !== null && !isId(brandId)) errors.brandId = "BRAND_INVALID";
  if (stockStatus && !STOCK_STATUSES.includes(stockStatus)) errors.stockStatus = "FILTER_INVALID";
  if (!STOCK_SORTS.includes(sort)) errors.sort = "SORT_INVALID";
  return {
    value: {
      shopId: readShop(query.shopId, errors),
      search: search || undefined,
      categoryId,
      brandId,
      stockStatus: stockStatus || undefined,
      sort,
      ...pageParams(query),
    },
    errors,
  };
};

/** Itihaas: variant, type, reason, tareekh se-tak, khoj, pagination */
export const listMovementsQueryValidator = (query) => {
  const errors = {};
  const type = str(query.type);
  const reason = str(query.reason);
  const variantId = optionalId(query.variantId);
  const batchId = optionalId(query.batchId);
  if (batchId !== null && !isId(batchId)) errors.batchId = "BATCH_INVALID";
  const from = str(query.from) ? parseDate(query.from) : null;
  const to = str(query.to) ? parseDate(query.to) : null;
  if (variantId !== null && !isId(variantId)) errors.variantId = "VARIANT_INVALID";
  if (type && !MOVEMENT_TYPES.includes(type)) errors.type = "MOVEMENT_TYPE_INVALID";
  if (reason && !ALL_REASONS.includes(reason)) errors.reason = "REASON_INVALID";
  if (str(query.from) && !from) errors.from = "DATE_INVALID";
  if (str(query.to) && !to) errors.to = "DATE_INVALID";
  if (from && to && from > to) errors.to = "DATE_RANGE_INVALID";
  return {
    value: {
      shopId: readShop(query.shopId, errors),
      variantId,
      batchId,
      type: type || undefined,
      reason: reason || undefined,
      from,
      to,
      search: str(query.search).slice(0, 100) || undefined,
      ...pageParams(query),
    },
    errors,
  };
};
