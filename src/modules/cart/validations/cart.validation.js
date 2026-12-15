// Cart / wishlist validators: (data) => { value, errors }   errors = { field: "CODE" }
import { str, optionalId, isId, pageParams } from "../../../core/validation.js";
import { LIMITS, CATALOG_SORTS } from "../config/cart.options.js";

/** shopId: khaali -> null (service customer ki apni shop lega); galat -> error */
const readShopId = (data, errors) => {
  const shopId = optionalId(data.shopId);
  if (shopId !== null && !isId(shopId)) errors.shopId = "SHOP_INVALID";
  return shopId;
};

/** Maatra: poori ginti 1..LIMITS.quantity ("2" bhi chalega) */
const readQuantity = (raw, errors, fallback) => {
  if ((raw === undefined || raw === null || raw === "") && fallback !== undefined) return fallback;
  const text = String(raw ?? "").trim();
  const n = /^\d+$/.test(text) ? Number(text) : NaN;
  if (!Number.isInteger(n) || n < 1) errors.quantity = "CART_QUANTITY_INVALID";
  else if (n > LIMITS.quantity) errors.quantity = "QUANTITY_TOO_HIGH";
  return n;
};

/** ?shopId= (cart, wishlist, clear) */
export const shopQueryValidator = (data) => {
  const errors = {};
  return { value: { shopId: readShopId(data, errors) }, errors };
};

/** POST /items: { shopId?, variantId, quantity? (default 1) } */
export const addItemValidator = (data) => {
  const errors = {};
  const shopId = readShopId(data, errors);
  const variantId = optionalId(data.variantId);
  if (!isId(variantId)) errors.variantId = "VARIANT_INVALID";
  const quantity = readQuantity(data.quantity, errors, 1);
  return { value: { shopId, variantId, quantity }, errors };
};

/** PATCH /items/:itemId: { quantity } */
export const updateItemValidator = (data) => {
  const errors = {};
  return { value: { quantity: readQuantity(data.quantity, errors) }, errors };
};

/** GET /catalog: khoj, category (subcategories samet), brand, sorting, sirf stock wale */
export const catalogQueryValidator = (data) => {
  const errors = {};
  const shopId = readShopId(data, errors);
  const search = str(data.search);
  if (search.length > 100) errors.search = "SEARCH_TOO_LONG";
  // Ek ya kai (filters ke checkbox): categoryId=3 ya categoryId=3,5
  const idList = (raw, field, code) => {
    const parts = str(raw === undefined || raw === null ? "" : String(raw)).split(",").map((x) => x.trim()).filter(Boolean);
    const ids = parts.map(Number);
    if (ids.some((n) => !isId(n)) || ids.length > 20) errors[field] = code;
    return [...new Set(ids.filter(isId))];
  };
  const categoryIds = idList(data.categoryId, "categoryId", "CATEGORY_INVALID");
  const brandIds = idList(data.brandId, "brandId", "BRAND_INVALID");
  const sort = str(data.sort) || "name_asc";
  if (!CATALOG_SORTS.includes(sort)) errors.sort = "SORT_INVALID";
  const inStock = data.inStock === "true" || data.inStock === true;
  const { page, limit } = pageParams(data, { defaultLimit: 12, maxLimit: 48 });
  return { value: { shopId, search: search || null, categoryIds, brandIds, sort, inStock, page, limit }, errors };
};

/** Guest cart (browser se): { shopId?, items: [{ variantId, quantity }] } - preview aur login ke baad merge */
export const guestCartValidator = (data) => {
  const errors = {};
  const shopId = readShopId(data, errors);
  const raw = Array.isArray(data.items) ? data.items : null;
  if (!raw) errors.items = "ITEMS_INVALID";
  else if (raw.length > LIMITS.items) errors.items = "CART_FULL";
  const seen = new Set();
  const items = [];
  for (const [i, it] of (raw || []).entries()) {
    const variantId = optionalId(it?.variantId);
    if (!isId(variantId)) {
      errors[`items.${i}.variantId`] = "VARIANT_INVALID";
      continue;
    }
    const itemErrors = {};
    const quantity = readQuantity(it?.quantity, itemErrors, 1);
    if (itemErrors.quantity) errors[`items.${i}.quantity`] = itemErrors.quantity;
    if (!seen.has(variantId)) items.push({ variantId, quantity });
    seen.add(variantId);
  }
  return { value: { shopId, items }, errors };
};
