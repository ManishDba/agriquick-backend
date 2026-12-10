// Category validators: (data) => { value, errors }   errors = { field: "ERROR_CODE" }
import { str, optionalId, isId, pageParams } from "../../../core/validation.js";

export const CATEGORY_STATUSES = ["active", "inactive"];
const SCOPES = ["all", "global", "shop"];

const readName = (raw, errors) => {
  const name = str(raw);
  if (!name) errors.name = "CATEGORY_NAME_REQUIRED";
  else if (name.length < 2 || name.length > 100) errors.name = "CATEGORY_NAME_INVALID";
  return name;
};

const readDescription = (raw, errors) => {
  const description = str(raw);
  if (description.length > 500) errors.description = "DESCRIPTION_TOO_LONG";
  return description || null;
};

const readId = (raw, field, errors) => {
  const id = optionalId(raw);
  if (id !== null && !isId(id)) errors[field] = field === "parentId" ? "PARENT_INVALID" : "SHOP_INVALID";
  return id;
};

const readSort = (raw, errors) => {
  if (raw === undefined || raw === null || raw === "") return 0;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > 9999) errors.sortOrder = "SORT_ORDER_INVALID";
  return n;
};

export const createCategoryValidator = (data) => {
  const errors = {};
  const value = {
    name: readName(data.name, errors),
    description: readDescription(data.description, errors),
    parentId: readId(data.parentId, "parentId", errors),
    shopId: readId(data.shopId, "shopId", errors), // sirf platform admin ke liye maana jata hai
    status: data.status === undefined ? "active" : data.status,
    sortOrder: readSort(data.sortOrder, errors),
  };
  if (!CATEGORY_STATUSES.includes(value.status)) errors.status = "STATUS_INVALID";
  return { value, errors };
};

/** Jo field bheji wahi badlegi. Shop (global/shop) baad mein nahi badalti. */
export const updateCategoryValidator = (data) => {
  const errors = {};
  const value = {};
  if (data.name !== undefined) value.name = readName(data.name, errors);
  if (data.description !== undefined) value.description = readDescription(data.description, errors);
  if (data.parentId !== undefined) value.parentId = readId(data.parentId, "parentId", errors);
  if (data.sortOrder !== undefined) value.sortOrder = readSort(data.sortOrder, errors);
  if (data.status !== undefined) {
    value.status = data.status;
    if (!CATEGORY_STATUSES.includes(data.status)) errors.status = "STATUS_INVALID";
  }
  if (!Object.keys(value).length && !Object.keys(errors).length) errors.body = "UPDATE_EMPTY";
  return { value, errors };
};

export const categoryStatusValidator = (data) => {
  const errors = {};
  if (!CATEGORY_STATUSES.includes(data.status)) errors.status = "STATUS_INVALID";
  return { value: { status: data.status }, errors };
};

/**
 * List filters:
 *   search, status, scope (all|global|shop), shopId (platform), page, limit
 *   parentId: "root" (sirf upar wali) | id (uske seedhe bachche) | khaali (sab)
 */
export const listCategoriesQueryValidator = (query) => {
  const errors = {};
  const search = str(query.search).slice(0, 100);
  const status = str(query.status);
  const scope = str(query.scope) || "all";
  const parentRaw = str(query.parentId);
  const shopId = optionalId(query.shopId);

  if (status && !CATEGORY_STATUSES.includes(status)) errors.status = "STATUS_INVALID";
  if (!SCOPES.includes(scope)) errors.scope = "SCOPE_INVALID";
  if (shopId !== null && !isId(shopId)) errors.shopId = "SHOP_INVALID";
  let parentId;
  if (parentRaw === "root") parentId = "root";
  else if (parentRaw) {
    parentId = Number(parentRaw);
    if (!isId(parentId)) errors.parentId = "PARENT_INVALID";
  }

  return {
    value: { search: search || undefined, status: status || undefined, scope, parentId, shopId, ...pageParams(query) },
    errors,
  };
};
