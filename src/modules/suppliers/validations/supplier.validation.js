// Supplier validators: (data) => { value, errors }   errors = { field: "ERROR_CODE" }
// Contact/pata/GST ke niyam core/fields.js se (shops jaise).
import { str, optionalId, isId, pageParams, parseAmount } from "../../../core/validation.js";
import { CONTACT_RULES, withRequired, readFields } from "../../../core/fields.js";
import { TRANSACTION_TYPES } from "../models/supplierTransaction.model.js";

export const SUPPLIER_STATUSES = ["active", "inactive"];

const RULES = {
  name: { required: true, min: 2, max: 150, code: "SUPPLIER_NAME_INVALID", requiredCode: "SUPPLIER_NAME_REQUIRED" },
  contactPerson: { min: 2, max: 150, code: "CONTACT_PERSON_INVALID" },
  ...withRequired(CONTACT_RULES, ["phone"]),
  notes: { max: 1000, code: "NOTES_TOO_LONG" },
  openingBalance: {
    clean: (v) => parseAmount(v),
    check: (v) => v >= 0,
    code: "OPENING_BALANCE_INVALID",
  },
};

export const createSupplierValidator = (data) => {
  const { value, errors } = readFields(data, RULES);
  value.openingBalance = value.openingBalance ?? 0;
  value.status = data.status === undefined ? "active" : data.status;
  if (!SUPPLIER_STATUSES.includes(value.status)) errors.status = "STATUS_INVALID";
  value.shopId = optionalId(data.shopId); // platform admin ke liye zaroori, shop admin ka apne aap
  if (value.shopId !== null && !isId(value.shopId)) errors.shopId = "SHOP_INVALID";
  return { value, errors };
};

/** Jo field bheji wahi badlegi. Shop baad mein nahi badalti. */
export const updateSupplierValidator = (data) => {
  const result = readFields(data, RULES, { partial: true });
  if (data.openingBalance !== undefined && result.value.openingBalance === null && !result.errors.openingBalance) {
    result.value.openingBalance = 0; // khaali = 0
  }
  return result;
};

export const supplierStatusValidator = (data) => {
  const errors = {};
  if (!SUPPLIER_STATUSES.includes(data.status)) errors.status = "STATUS_INVALID";
  return { value: { status: data.status }, errors };
};

/** search, status, shopId (platform), outstanding=true (sirf jinka baaki hai), page, limit */
export const listSuppliersQueryValidator = (query) => {
  const errors = {};
  const search = str(query.search).slice(0, 100);
  const status = str(query.status);
  const shopId = optionalId(query.shopId);
  const outstanding = str(query.outstanding);
  if (status && !SUPPLIER_STATUSES.includes(status)) errors.status = "STATUS_INVALID";
  if (shopId !== null && !isId(shopId)) errors.shopId = "SHOP_INVALID";
  if (outstanding && outstanding !== "true") errors.outstanding = "FILTER_INVALID";
  return {
    value: { search: search || undefined, status: status || undefined, shopId, outstandingOnly: outstanding === "true", ...pageParams(query) },
    errors,
  };
};

export const listTransactionsQueryValidator = (query) => {
  const errors = {};
  const type = str(query.type);
  if (type && !TRANSACTION_TYPES.includes(type)) errors.type = "TRANSACTION_TYPE_INVALID";
  return { value: { type: type || undefined, ...pageParams(query) }, errors };
};
