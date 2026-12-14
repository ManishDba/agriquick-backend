import { str, optionalId, isId, pageParams } from "../../../core/validation.js";
import { CATEGORIES, STATUSES, PRIORITIES, LIMITS } from "../config/complaint.options.js";

const text = (data, f, max, errors, requiredCode, longCode) => {
  const v = typeof data[f] === "string" ? data[f].replace(/\r\n/g, "\n").trim() : "";
  if (!v) errors[f] = requiredCode;
  else if (v.length > max) errors[f] = longCode;
  return v;
};

export const createValidator = (data) => {
  const errors = {};
  const category = str(data.category);
  if (!CATEGORIES.includes(category)) errors.category = "COMPLAINT_CATEGORY_INVALID";
  const subject = text(data, "subject", LIMITS.subject, errors, "SUBJECT_REQUIRED", "SUBJECT_TOO_LONG");
  const description = text(data, "description", LIMITS.description, errors, "DESCRIPTION_REQUIRED", "DESCRIPTION_TOO_LONG");
  const orderId = optionalId(data.orderId);
  if (orderId !== null && !isId(orderId)) errors.orderId = "INVALID_ID";
  const shopId = optionalId(data.shopId);
  if (shopId !== null && !isId(shopId)) errors.shopId = "INVALID_ID";
  return { value: { category, subject, description, orderId, shopId }, errors };
};

export const messageValidator = (data) => {
  const errors = {};
  const message = text(data, "message", LIMITS.message, errors, "MESSAGE_REQUIRED", "MESSAGE_TOO_LONG");
  if (data.internal !== undefined && typeof data.internal !== "boolean") errors.internal = "INTERNAL_INVALID";
  return { value: { message, internal: data.internal === true }, errors };
};

export const updateValidator = (data) => {
  const errors = {};
  const value = {};
  if (data.status !== undefined) {
    if (!STATUSES.includes(data.status)) errors.status = "STATUS_INVALID";
    else value.status = data.status;
  }
  if (data.priority !== undefined) {
    if (!PRIORITIES.includes(data.priority)) errors.priority = "PRIORITY_INVALID";
    else value.priority = data.priority;
  }
  if (!Object.keys(value).length && !Object.keys(errors).length) errors.status = "NOTHING_TO_UPDATE";
  return { value, errors };
};

export const listQuery = (data) => {
  const errors = {};
  const pick = (f, list) => {
    const v = str(data[f]) || null;
    if (v && !list.includes(v)) errors[f] = "FILTER_INVALID";
    return v;
  };
  const shopId = optionalId(data.shopId);
  if (shopId !== null && !isId(shopId)) errors.shopId = "INVALID_ID";
  return {
    value: { status: pick("status", STATUSES), category: pick("category", CATEGORIES), priority: pick("priority", PRIORITIES), open: data.open === "true", shopId, search: str(data.search).slice(0, 100) || null, ...pageParams(data, { defaultLimit: 20, maxLimit: 100 }) },
    errors,
  };
};
