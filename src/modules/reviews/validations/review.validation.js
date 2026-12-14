// Reviews validators: (data) => { value, errors }. Multipart (tasveer ke saath) mein sab text aata hai.
import { str, pageParams, optionalId, isId } from "../../../core/validation.js";
import { RATINGS, REVIEW_STATUSES, HIDE_REASONS, SORTS, MANAGE_SORTS, LIMITS } from "../config/review.options.js";

const has = (data, f) => data[f] !== undefined;
const readRating = (raw, errors, required) => {
  if (raw === undefined || raw === "") {
    if (required) errors.rating = "RATING_REQUIRED";
    return undefined;
  }
  const n = Number(raw);
  if (!RATINGS.includes(n)) errors.rating = "RATING_INVALID";
  return n;
};
const readText = (data, field, max, errors, code) => {
  const v = typeof data[field] === "string" ? data[field].replace(/\r\n/g, "\n").trim() : "";
  if (v.length > max) errors[field] = code;
  return v || null;
};
const readIds = (raw) => {
  if (raw === undefined || raw === "") return [];
  const list = Array.isArray(raw) ? raw : String(raw).split(",");
  return list.map((x) => Number(String(x).trim()));
};

/** POST /reviews: { orderId, productId, rating, title?, comment? } */
export const createValidator = (data) => {
  const errors = {};
  const orderId = Number(data.orderId);
  const productId = Number(data.productId);
  if (!isId(orderId)) errors.orderId = "ORDER_REQUIRED";
  if (!isId(productId)) errors.productId = "PRODUCT_REQUIRED";
  const value = { orderId, productId, rating: readRating(data.rating, errors, true), title: readText(data, "title", LIMITS.title, errors, "REVIEW_TITLE_TOO_LONG"), comment: readText(data, "comment", LIMITS.comment, errors, "REVIEW_COMMENT_TOO_LONG") };
  return { value, errors };
};

/** PATCH /reviews/:id: jo bheja wahi badle; removeImageIds "3,4" */
export const updateValidator = (data) => {
  const errors = {};
  const value = {};
  if (has(data, "rating")) value.rating = readRating(data.rating, errors, true);
  if (has(data, "title")) value.title = readText(data, "title", LIMITS.title, errors, "REVIEW_TITLE_TOO_LONG");
  if (has(data, "comment")) value.comment = readText(data, "comment", LIMITS.comment, errors, "REVIEW_COMMENT_TOO_LONG");
  value.removeImageIds = readIds(data.removeImageIds);
  if (value.removeImageIds.some((id) => !isId(id))) errors.removeImageIds = "INVALID_ID";
  return { value, errors };
};

/** GET /reviews/products/:productId */
export const productListQuery = (data) => {
  const errors = {};
  const rating = data.rating ? Number(data.rating) : null;
  if (rating !== null && !RATINGS.includes(rating)) errors.rating = "RATING_INVALID";
  const sort = str(data.sort) || "newest";
  if (!SORTS.includes(sort)) errors.sort = "SORT_INVALID";
  return { value: { rating, sort, withImages: data.withImages === "true" || data.withImages === "1", ...pageParams(data, { defaultLimit: 10, maxLimit: 50 }) }, errors };
};

/** GET /reviews/summary?productIds=1,2,3 (max 100) */
export const summaryQuery = (data) => {
  const productIds = [...new Set(readIds(data.productIds))];
  const errors = {};
  if (productIds.some((id) => !isId(id)) || productIds.length > 100) errors.productIds = "INVALID_ID";
  return { value: { productIds }, errors };
};

export const eligibleQuery = (data) => {
  const productId = optionalId(data.productId);
  return { value: { productId }, errors: productId !== null && !isId(productId) ? { productId: "INVALID_ID" } : {} };
};

export const mineQuery = (data) => ({ value: pageParams(data, { defaultLimit: 10, maxLimit: 50 }), errors: {} });

/** GET /reviews (shop admin / super admin) */
export const manageQuery = (data) => {
  const errors = {};
  const status = str(data.status) || null;
  if (status && !REVIEW_STATUSES.includes(status)) errors.status = "STATUS_INVALID";
  const rating = data.rating ? Number(data.rating) : null;
  if (rating !== null && !RATINGS.includes(rating)) errors.rating = "RATING_INVALID";
  const replied = str(data.replied) || null;
  if (replied && !["yes", "no"].includes(replied)) errors.replied = "FILTER_INVALID";
  const sort = str(data.sort) || "newest";
  if (!MANAGE_SORTS.includes(sort)) errors.sort = "SORT_INVALID";
  const productId = optionalId(data.productId);
  if (productId !== null && !isId(productId)) errors.productId = "INVALID_ID";
  const shopId = optionalId(data.shopId);
  if (shopId !== null && !isId(shopId)) errors.shopId = "INVALID_ID";
  const search = str(data.search).slice(0, 100) || null;
  return { value: { status, rating, replied, sort, productId, shopId, search, ...pageParams(data, { defaultLimit: 20, maxLimit: 100 }) }, errors };
};

export const replyValidator = (data) => {
  const errors = {};
  const reply = readText(data, "reply", LIMITS.reply, errors, "REPLY_TOO_LONG");
  if (!reply && !errors.reply) errors.reply = "REPLY_REQUIRED";
  return { value: { reply }, errors };
};

/** { status: HIDDEN | PUBLISHED, reason (HIDDEN par zaroori), note? } */
export const moderationValidator = (data) => {
  const errors = {};
  const status = str(data.status);
  if (!REVIEW_STATUSES.includes(status)) errors.status = "STATUS_INVALID";
  const reason = str(data.reason) || null;
  if (status === "HIDDEN" && !reason) errors.reason = "HIDE_REASON_REQUIRED";
  else if (reason && !HIDE_REASONS.includes(reason)) errors.reason = "HIDE_REASON_INVALID";
  const note = readText(data, "note", LIMITS.note, errors, "NOTE_TOO_LONG");
  return { value: { status, reason: status === "HIDDEN" ? reason : null, note }, errors };
};
