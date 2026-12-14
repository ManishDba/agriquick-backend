// Offer validators
import { str, parseAmount, parseDate, optionalId, isId, pageParams } from "../../../core/validation.js";
import { DISCOUNT_TYPES, OFFER_STATES, LIMITS } from "../config/offer.options.js";

const read = (data, { partial }) => {
  const errors = {};
  const value = {};
  const want = (f) => !partial || data[f] !== undefined;
  if (want("title")) {
    value.title = str(data.title);
    if (!value.title) errors.title = "TITLE_REQUIRED";
    else if (value.title.length > LIMITS.title) errors.title = "TITLE_TOO_LONG";
  }
  if (want("description")) {
    value.description = str(data.description) || null;
    if (value.description && value.description.length > LIMITS.description) errors.description = "DESCRIPTION_TOO_LONG";
  }
  if (want("code")) {
    value.code = str(data.code).toUpperCase() || null;
    if (value.code && !/^[A-Z0-9]{4,20}$/.test(value.code)) errors.code = "OFFER_CODE_INVALID";
  }
  if (want("discountType")) {
    value.discountType = str(data.discountType);
    if (!DISCOUNT_TYPES.includes(value.discountType)) errors.discountType = "DISCOUNT_TYPE_INVALID";
  }
  if (want("discountValue")) {
    value.discountValue = parseAmount(data.discountValue);
    if (value.discountValue === null || value.discountValue <= 0 || value.discountValue > LIMITS.maxAmount) errors.discountValue = "DISCOUNT_INVALID";
    else if ((value.discountType || data.discountType) === "PERCENT" && value.discountValue > LIMITS.maxPercent) errors.discountValue = "DISCOUNT_TOO_HIGH";
  }
  for (const f of ["minOrderAmount", "maxDiscount"]) {
    if (want(f)) {
      const raw = data[f];
      value[f] = raw === undefined || raw === null || raw === "" ? (f === "minOrderAmount" ? 0 : null) : parseAmount(raw);
      if (raw !== undefined && raw !== null && raw !== "" && (value[f] === null || value[f] < 0)) errors[f] = "AMOUNT_INVALID";
    }
  }
  for (const f of ["startsAt", "endsAt"]) {
    if (want(f)) {
      value[f] = parseDate(data[f]);
      if (!value[f]) errors[f] = "DATE_INVALID";
    }
  }
  if (value.startsAt && value.endsAt && value.startsAt > value.endsAt) errors.endsAt = "OFFER_DATES_INVALID";
  if (data.active !== undefined) {
    if (typeof data.active !== "boolean") errors.active = "ACTIVE_INVALID";
    else value.active = data.active;
  }
  return { value, errors };
};

export const createValidator = (data) => {
  const { value, errors } = read(data, { partial: false });
  const shopId = optionalId(data.shopId);
  if (shopId !== null && !isId(shopId)) errors.shopId = "INVALID_ID";
  return { value: { ...value, shopId }, errors };
};
export const updateValidator = (data) => {
  const r = read(data, { partial: true });
  if (!Object.keys(r.value).length && !Object.keys(r.errors).length) r.errors.title = "NOTHING_TO_UPDATE";
  return r;
};
export const listQuery = (data) => {
  const errors = {};
  const state = str(data.state) || null;
  if (state && !OFFER_STATES.includes(state)) errors.state = "STATUS_INVALID";
  const shopId = optionalId(data.shopId);
  if (shopId !== null && !isId(shopId)) errors.shopId = "INVALID_ID";
  const scope = str(data.scope) || null;
  return { value: { state, shopId, scope: scope === "platform" ? "platform" : null, search: str(data.search).slice(0, 100) || null, ...pageParams(data, { defaultLimit: 20, maxLimit: 100 }) }, errors };
};
export const activeQuery = (data) => {
  const shopId = optionalId(data.shopId);
  return { value: { shopId }, errors: shopId !== null && !isId(shopId) ? { shopId: "INVALID_ID" } : {} };
};
