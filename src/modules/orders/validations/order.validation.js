// Order validators: (data) => { value, errors }   errors = { field: "CODE" } / { "deliveryAddress.city": "CODE" }
import { str, optionalId, isId, pageParams, parseAmount, parseDate } from "../../../core/validation.js";
import { CONTACT_RULES, readFields } from "../../../core/fields.js";
import { ORDER_STATUSES, FULFILLMENT_TYPES, PAYMENT_METHODS, PAYMENT_STATUSES, LIMITS } from "../config/order.options.js";

// Pata (billing / delivery): naam + mobile + pata + shehar/gaon + rajya + pincode; landmark marzi
const ADDRESS_RULES = {
  name: { required: true, min: 2, max: 150, code: "NAME_INVALID" },
  phone: { ...CONTACT_RULES.phone, required: true },
  address: { ...CONTACT_RULES.address, required: true },
  landmark: { max: 150, code: "LANDMARK_INVALID" },
  city: { ...CONTACT_RULES.city, required: true },
  state: { ...CONTACT_RULES.state, required: true },
  pincode: { ...CONTACT_RULES.pincode, required: true },
};

/** Pata padho; galti "<prefix>.<field>" par (form usi field par dikhaye) */
const readAddress = (raw, prefix, errors) => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    errors[prefix] = "ADDRESS_REQUIRED";
    return null;
  }
  const { value, errors: own } = readFields(raw, ADDRESS_RULES);
  for (const [field, code] of Object.entries(own)) errors[`${prefix}.${field}`] = code;
  return value;
};

const readText = (raw, field, max, errors) => {
  const text = str(raw);
  if (text.length > max) errors[field] = "TEXT_TOO_LONG";
  return text || null;
};

/** Address book: { label?, name, phone, address, landmark?, city, state, pincode, isDefault? } (wahi niyam jo order ke pate ka) */
export const addressValidator = (data, { partial = false } = {}) => {
  const errors = {};
  const raw = data || {};
  const { value, errors: own } = readFields(raw, ADDRESS_RULES, { partial });
  Object.assign(errors, own);
  if (errors.body === "UPDATE_EMPTY" && (raw.isDefault !== undefined || raw.label !== undefined)) delete errors.body; // sirf default / label badla
  if (raw.label !== undefined) {
    value.label = str(raw.label) || null;
    if (value.label && value.label.length > 40) errors.label = "LABEL_TOO_LONG";
  }
  if (raw.isDefault !== undefined) {
    if (typeof raw.isDefault !== "boolean") errors.isDefault = "VALUE_INVALID";
    else value.isDefault = raw.isDefault;
  }
  return { value, errors };
};
export const addressUpdateValidator = (data) => addressValidator(data, { partial: true });

/**
 * POST /orders (cart se order):
 *   { shopId?, requestId, fulfillment, paymentMethod?, codAdvancePercent?, deliveryAddress?, billingSameAsDelivery?, billingAddress?, note? }
 * delivery -> deliveryAddress zaroori; billing = delivery (billingSameAsDelivery) ya alag
 * pickup   -> billingAddress zaroori (bill ke liye)
 */
export const placeOrderValidator = (data) => {
  const errors = {};
  const shopId = optionalId(data.shopId);
  if (shopId !== null && !isId(shopId)) errors.shopId = "SHOP_INVALID";

  const requestId = str(data.requestId);
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(requestId)) errors.requestId = "REQUEST_ID_INVALID";

  const fulfillment = str(data.fulfillment);
  if (!FULFILLMENT_TYPES.includes(fulfillment)) errors.fulfillment = "FULFILLMENT_INVALID";
  const paymentMethod = str(data.paymentMethod) || "cod";
  if (!PAYMENT_METHODS.includes(paymentMethod)) errors.paymentMethod = "PAYMENT_METHOD_INVALID";
  const codAdvancePercent = Number(data.codAdvancePercent) || 0; // shop ke niyam: service (codAdvanceFor)

  let deliveryAddress = null;
  let billingAddress = null;
  if (fulfillment === "delivery") {
    deliveryAddress = readAddress(data.deliveryAddress, "deliveryAddress", errors);
    billingAddress = data.billingSameAsDelivery === false ? readAddress(data.billingAddress, "billingAddress", errors) : deliveryAddress;
  } else if (fulfillment === "pickup") {
    billingAddress = readAddress(data.billingAddress, "billingAddress", errors);
  }
  const note = readText(data.note, "note", LIMITS.note, errors);

  return { value: { shopId, requestId, fulfillment, paymentMethod, codAdvancePercent, deliveryAddress, billingAddress, note }, errors };
};

/** POST /orders/:id/status: { status, note? } */
export const statusValidator = (data) => {
  const errors = {};
  const status = str(data.status);
  if (!ORDER_STATUSES.includes(status) || status === "PENDING") errors.status = "STATUS_INVALID";
  const note = readText(data.note, "note", LIMITS.note, errors);
  return { value: { status, note }, errors };
};

/** POST /orders/:id/cancel: { reason? } */
export const cancelValidator = (data) => {
  const errors = {};
  return { value: { reason: readText(data.reason, "reason", LIMITS.reason, errors) }, errors };
};

/** PATCH /orders/:id/discount: { discount } (rupaye, 0 = hatao) */
export const discountValidator = (data) => {
  const errors = {};
  const discount = parseAmount(data.discount);
  if (discount === null || discount < 0) errors.discount = "DISCOUNT_INVALID";
  return { value: { discount }, errors };
};

/** GET /orders: khoj (order no., customer naam/mobile), status, prakaar, payment, tareekh, shop (platform) */
export const listOrdersQuery = (data) => {
  const errors = {};
  const search = str(data.search);
  if (search.length > 100) errors.search = "SEARCH_TOO_LONG";
  const status = str(data.status);
  if (status && !ORDER_STATUSES.includes(status)) errors.status = "STATUS_INVALID";
  const fulfillment = str(data.fulfillment);
  if (fulfillment && !FULFILLMENT_TYPES.includes(fulfillment)) errors.fulfillment = "FULFILLMENT_INVALID";
  const paymentStatus = str(data.paymentStatus);
  if (paymentStatus && !PAYMENT_STATUSES.includes(paymentStatus)) errors.paymentStatus = "PAYMENT_STATUS_INVALID";
  const from = data.from ? parseDate(data.from) : null;
  if (data.from && !from) errors.from = "DATE_INVALID";
  const to = data.to ? parseDate(data.to) : null;
  if (data.to && !to) errors.to = "DATE_INVALID";
  const shopId = optionalId(data.shopId);
  if (shopId !== null && !isId(shopId)) errors.shopId = "SHOP_INVALID";
  const { page, limit } = pageParams(data);
  return {
    value: { search: search || null, status: status || null, fulfillment: fulfillment || null, paymentStatus: paymentStatus || null, from, to, shopId, page, limit },
    errors,
  };
};
