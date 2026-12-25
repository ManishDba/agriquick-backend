// Product validators: (data) => { value, errors }   errors = { field: "CODE" } / { "variants.1.sku": "CODE" }
import { str, optionalId, isId, pageParams, parseAmount, parseQuantity, parseHttpUrl } from "../../../core/validation.js";
import { UNITS, GST_RATES, PRODUCT_STATUSES, LIMITS, SORTS, PHOTO_FILTERS } from "../config/product.options.js";

const SKU_RE = /^[A-Z0-9][A-Z0-9._/-]{1,49}$/;
const BARCODE_RE = /^[0-9A-Za-z-]{4,64}$/;
const MAX_PACK = 100000;

const readId = (raw, field, code, errors) => {
  const id = optionalId(raw);
  if (id !== null && !isId(id)) errors[field] = code;
  return id;
};

/** MRP: bheja hi nahi -> undefined (purana rahe), khaali -> null (hatao), galat -> NaN */
const readMrp = (raw) => {
  if (raw === undefined) return undefined;
  if (raw === null || str(String(raw)) === "") return null;
  const n = parseAmount(raw);
  return n === null || n <= 0 ? NaN : n;
};

/** Ek variant (pack size). i = list mein jagah (error path ke liye) */
const readVariant = (raw, i, errors) => {
  const v = raw && typeof raw === "object" ? raw : {};
  const at = (field, code) => (errors[`variants.${i}.${field}`] = code);

  const id = optionalId(v.id);
  if (id !== null && !isId(id)) at("id", "VARIANT_INVALID");

  const packSize = parseQuantity(v.packSize, MAX_PACK);
  if (packSize === null || packSize <= 0) at("packSize", "PACK_SIZE_INVALID");

  const name = str(v.name);
  if (name.length > 60) at("name", "VARIANT_NAME_TOO_LONG");

  const sku = str(v.sku).toUpperCase().replace(/\s+/g, "-");
  if (sku && !SKU_RE.test(sku)) at("sku", "SKU_INVALID");

  const barcode = str(v.barcode);
  if (barcode && !BARCODE_RE.test(barcode)) at("barcode", "BARCODE_INVALID");

  // Khaali = daam tay nahi (sirf global catalog mein chalta hai; shop product par service rokti hai)
  const priceGiven = !(v.sellingPrice === undefined || v.sellingPrice === null || str(String(v.sellingPrice)) === "");
  const sellingPrice = priceGiven ? parseAmount(v.sellingPrice) : null;
  if (priceGiven && (sellingPrice === null || sellingPrice <= 0)) at("sellingPrice", "SELLING_PRICE_INVALID");
  // Khaali = tay nahi (null), ₹0 nahi - koi daam apne aap nahi bharta
  const purchaseGiven = str(String(v.purchasePrice ?? "")) !== "";
  const purchasePrice = purchaseGiven ? parseAmount(v.purchasePrice) : null;
  if (purchaseGiven && (purchasePrice === null || purchasePrice < 0)) at("purchasePrice", "PURCHASE_PRICE_INVALID");

  const mrp = readMrp(v.mrp);
  if (Number.isNaN(mrp)) at("mrp", "MRP_INVALID");

  const status = v.status === undefined ? "active" : v.status;
  if (!PRODUCT_STATUSES.includes(status)) at("status", "STATUS_INVALID");

  return { id, packSize, name: name || null, sku: sku || null, barcode: barcode || null, sellingPrice, purchasePrice, mrp, status };
};

/** Product ke fields. partial = update (sirf bheji gayi) */
const readProduct = (data, { partial }) => {
  const errors = {};
  const value = {};
  const has = (f) => !partial || data[f] !== undefined;

  if (has("name")) {
    value.name = str(data.name);
    if (!value.name) errors.name = "PRODUCT_NAME_REQUIRED";
    else if (value.name.length < 2 || value.name.length > 200) errors.name = "PRODUCT_NAME_INVALID";
  }
  if (has("description")) {
    value.description = str(data.description) || null;
    if (value.description && value.description.length > 5000) errors.description = "DESCRIPTION_TOO_LONG";
  }
  if (has("categoryId")) {
    value.categoryId = readId(data.categoryId, "categoryId", "CATEGORY_INVALID", errors);
    if (value.categoryId === null && !errors.categoryId) errors.categoryId = "CATEGORY_REQUIRED";
  }
  if (has("brandId")) value.brandId = readId(data.brandId, "brandId", "BRAND_INVALID", errors);
  if (has("supplierId")) value.supplierId = readId(data.supplierId, "supplierId", "SUPPLIER_INVALID", errors);
  if (has("unit")) {
    value.unit = data.unit ?? "kg";
    if (!UNITS.includes(value.unit)) errors.unit = "UNIT_INVALID";
  }
  if (has("gstRate")) {
    // null = abhi tay nahi (tay hone tak bikta nahi); khaali = 0 (purana tareeka)
    value.gstRate = data.gstRate === null ? null : data.gstRate === undefined || data.gstRate === "" ? 0 : Number(data.gstRate);
    if (value.gstRate !== null && !GST_RATES.includes(value.gstRate)) errors.gstRate = "GST_RATE_INVALID";
  }
  // Asli catalog ki jaankari (manufacturer, specs [{ label, value }], source URL)
  if (has("manufacturer")) {
    value.manufacturer = str(data.manufacturer) || null;
    if (value.manufacturer && value.manufacturer.length > 150) errors.manufacturer = "MANUFACTURER_TOO_LONG";
  }
  if (has("sourceUrl")) {
    const raw = str(data.sourceUrl);
    value.sourceUrl = raw ? parseHttpUrl(raw, 500) : null;
    if (raw && !value.sourceUrl) errors.sourceUrl = "SOURCE_URL_INVALID";
  }
  if (has("specifications")) {
    const list = data.specifications ?? [];
    if (!Array.isArray(list) || list.length > LIMITS.specifications) errors.specifications = "SPECIFICATIONS_INVALID";
    else {
      value.specifications = list
        .map((row) => ({ label: str(row?.label), value: str(row?.value) }))
        .filter((row) => row.label || row.value);
      if (value.specifications.some((row) => !row.label || !row.value || row.label.length > 80 || row.value.length > 300)) errors.specifications = "SPECIFICATIONS_INVALID";
    }
  }
  if (has("taxInclusive")) {
    value.taxInclusive = data.taxInclusive === undefined ? true : data.taxInclusive;
    if (typeof value.taxInclusive !== "boolean") errors.taxInclusive = "TAX_INCLUSIVE_INVALID";
  }
  if (has("status")) {
    value.status = data.status ?? "active";
    if (!PRODUCT_STATUSES.includes(value.status)) errors.status = "STATUS_INVALID";
  }

  // Variants: banate waqt zaroori (kam se kam 1); update mein bheje to poori list (jo na ho wo hata)
  if (has("variants")) {
    if (!Array.isArray(data.variants) || data.variants.length === 0) errors.variants = "VARIANTS_REQUIRED";
    else if (data.variants.length > LIMITS.variants) errors.variants = "VARIANTS_TOO_MANY";
    else {
      value.variants = data.variants.map((v, i) => readVariant(v, i, errors));
      // Ek product mein ek pack size / SKU / barcode ek hi baar
      const seen = { packSize: new Map(), sku: new Map(), barcode: new Map() };
      value.variants.forEach((v, i) => {
        for (const field of ["packSize", "sku", "barcode"]) {
          const key = field === "packSize" ? v.packSize : v[field]?.toUpperCase();
          if (key === null || key === undefined) continue;
          if (seen[field].has(key)) errors[`variants.${i}.${field}`] = "VARIANT_DUPLICATE";
          else seen[field].set(key, i);
        }
      });
    }
  }

  if (partial && !Object.keys(value).length && !Object.keys(errors).length) errors.body = "UPDATE_EMPTY";
  return { value, errors };
};

export const createProductValidator = (data) => {
  const { value, errors } = readProduct(data, { partial: false });
  value.shopId = readId(data.shopId, "shopId", "SHOP_INVALID", errors); // sirf platform ke liye maana jata hai
  return { value, errors };
};

export const updateProductValidator = (data) => readProduct(data, { partial: true });

export const productStatusValidator = (data) => {
  const errors = {};
  if (!PRODUCT_STATUSES.includes(data.status)) errors.status = "STATUS_INVALID";
  return { value: { status: data.status }, errors };
};

/** Shop admin: global product ke variant ka apna daam. Khaali = global daam. */
export const shopPriceValidator = (data) => {
  const errors = {};
  const read = (field, code) => {
    if (data[field] === undefined || data[field] === null || data[field] === "") return null;
    const n = parseAmount(data[field]);
    if (n === null || n < 0 || (field === "sellingPrice" && n === 0)) errors[field] = code;
    return n;
  };
  const value = {
    sellingPrice: read("sellingPrice", "SELLING_PRICE_INVALID"),
    purchasePrice: read("purchasePrice", "PURCHASE_PRICE_INVALID"),
    mrp: readMrp(data.mrp),
    isAvailable: data.isAvailable === undefined ? true : data.isAvailable,
  };
  if (Number.isNaN(value.mrp)) errors.mrp = "MRP_INVALID";
  if (typeof value.isAvailable !== "boolean") errors.isAvailable = "AVAILABLE_INVALID";
  return { value, errors };
};

/** Khoj, filters, sorting, pagination */
export const listProductsQueryValidator = (query) => {
  const errors = {};
  const search = str(query.search).slice(0, 100);
  const status = str(query.status);
  const scope = str(query.scope) || "all";
  const sort = str(query.sort) || "newest";
  const ids = {};
  for (const [field, code] of [
    ["categoryId", "CATEGORY_INVALID"],
    ["brandId", "BRAND_INVALID"],
    ["supplierId", "SUPPLIER_INVALID"],
    ["shopId", "SHOP_INVALID"],
  ]) {
    ids[field] = readId(query[field], field, code, errors);
  }
  if (status && !PRODUCT_STATUSES.includes(status)) errors.status = "STATUS_INVALID";
  if (!["all", "global", "shop", "mine"].includes(scope)) errors.scope = "SCOPE_INVALID";
  if (!SORTS.includes(sort)) errors.sort = "SORT_INVALID";
  const photo = str(query.photo);
  if (photo && !PHOTO_FILTERS.includes(photo)) errors.photo = "PHOTO_FILTER_INVALID";
  return { value: { search: search || undefined, status: status || undefined, photo: photo || undefined, scope, sort, ...ids, ...pageParams(query) }, errors };
};

/**
 * Tasveer ki jaankari: alt text, source (kahan se), license (kis haq se).
 * Upload (multipart) aur PATCH dono mein. partial = sirf bheje gaye field.
 */
export const imageMetaValidator = (data, { partial = false } = {}) => {
  const errors = {};
  const value = {};
  const has = (field) => data[field] !== undefined;
  if (!partial || has("altText")) {
    const altText = str(data.altText);
    if (altText.length > 200) errors.altText = "IMAGE_ALT_TOO_LONG";
    value.altText = altText || null;
  }
  if (!partial || has("source")) {
    const raw = str(data.source);
    value.source = raw ? parseHttpUrl(raw, 500) : null;
    if (raw && !value.source) errors.source = "IMAGE_SOURCE_INVALID";
  }
  if (!partial || has("license")) {
    const license = str(data.license);
    if (license.length > 200) errors.license = "IMAGE_LICENSE_TOO_LONG";
    value.license = license || null;
  }
  if (partial && !Object.keys(value).length) errors.altText = "NOTHING_TO_UPDATE";
  return { value, errors };
};
export const imageMetaUpdateValidator = (data) => imageMetaValidator(data, { partial: true });
