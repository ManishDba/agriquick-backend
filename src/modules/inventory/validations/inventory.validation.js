// Inventory validators: (data) => { value, errors }   errors = { field: "CODE" }
import { str, optionalId, isId, pageParams, parseQuantity, parseDate, today } from "../../../core/validation.js";
import { MOVEMENT_REASONS, MOVEMENT_TYPES, ALL_REASONS, STOCK_STATUSES, MAX_QUANTITY } from "../config/inventory.options.js";

const STOCK_SORTS = ["name_asc", "available_asc", "available_desc"];

/** Platform admin ke liye shop (shop admin ki apne aap) */
const readShop = (raw, errors) => {
  const id = optionalId(raw);
  if (id !== null && !isId(id)) errors.shopId = "SHOP_INVALID";
  return id;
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

  return { value: { type, reason, quantity, note: note || null, movementDate, shopId: readShop(data.shopId, errors) }, errors };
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
