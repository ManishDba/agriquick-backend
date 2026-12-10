// Brand validators: (data) => { value, errors }   errors = { field: "ERROR_CODE" }
import { str, optionalId, isId, pageParams } from "../../../core/validation.js";

export const BRAND_STATUSES = ["active", "inactive"];
const SCOPES = ["all", "global", "shop"];

// Har field ka niyam (create aur update dono yahi use karte hain)
const FIELDS = {
  name: (raw, errors) => {
    const name = str(raw);
    if (!name) errors.name = "BRAND_NAME_REQUIRED";
    else if (name.length < 2 || name.length > 100) errors.name = "BRAND_NAME_INVALID";
    return name;
  },
  description: (raw, errors) => {
    const text = str(raw);
    if (text.length > 500) errors.description = "DESCRIPTION_TOO_LONG";
    return text || null;
  },
  status: (raw, errors) => {
    if (!BRAND_STATUSES.includes(raw)) errors.status = "STATUS_INVALID";
    return raw;
  },
};

export const createBrandValidator = (data) => {
  const errors = {};
  const value = {
    name: FIELDS.name(data.name, errors),
    description: FIELDS.description(data.description, errors),
    status: data.status === undefined ? "active" : FIELDS.status(data.status, errors),
    shopId: optionalId(data.shopId), // sirf platform admin ke liye maana jata hai
  };
  if (value.shopId !== null && !isId(value.shopId)) errors.shopId = "SHOP_INVALID";
  return { value, errors };
};

/** Jo field bheji wahi badlegi. Global/shop baad mein nahi badalta. */
export const updateBrandValidator = (data) => {
  const errors = {};
  const value = {};
  for (const [field, read] of Object.entries(FIELDS)) {
    if (data[field] !== undefined) value[field] = read(data[field], errors);
  }
  if (!Object.keys(value).length && !Object.keys(errors).length) errors.body = "UPDATE_EMPTY";
  return { value, errors };
};

export const brandStatusValidator = (data) => {
  const errors = {};
  return { value: { status: FIELDS.status(data.status, errors) }, errors };
};

/** search, status, scope (all|global|shop), shopId (platform), page, limit */
export const listBrandsQueryValidator = (query) => {
  const errors = {};
  const search = str(query.search).slice(0, 100);
  const status = str(query.status);
  const scope = str(query.scope) || "all";
  const shopId = optionalId(query.shopId);

  if (status && !BRAND_STATUSES.includes(status)) errors.status = "STATUS_INVALID";
  if (!SCOPES.includes(scope)) errors.scope = "SCOPE_INVALID";
  if (shopId !== null && !isId(shopId)) errors.shopId = "SHOP_INVALID";

  return { value: { search: search || undefined, status: status || undefined, scope, shopId, ...pageParams(query) }, errors };
};
