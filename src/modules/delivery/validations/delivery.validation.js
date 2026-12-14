// Delivery validators: (data) => { value, errors }
import { str, optionalId, isId, pageParams, normalizePhone, EMAIL_RE } from "../../../core/validation.js";
import { AVAILABILITY, VERIFICATION, VEHICLE_TYPES, ACCOUNT_STATUSES, LIMITS, ASSIGNMENT_STATUSES, PARTNER_STATUS_CHOICES, FAILURE_REASONS, RECEIVER_RELATIONS, PROOF_LIMITS, otpLength } from "../config/delivery.options.js";

// Gaadi number (India): MH 12 AB 1234 / MH12AB1234 -> "MH12AB1234"
const VEHICLE_RE = /^[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{1,4}$/;
const LICENSE_RE = /^[A-Z0-9-]{5,20}$/;
const has = (data, f) => data[f] !== undefined;

const readPartner = (data, { partial }) => {
  const errors = {};
  const value = {};
  const want = (f) => !partial || has(data, f);
  if (want("name")) {
    value.name = str(data.name);
    if (value.name.length < 2 || value.name.length > 150) errors.name = value.name ? "NAME_INVALID" : "NAME_REQUIRED";
  }
  if (want("phone")) {
    const raw = str(data.phone);
    value.phone = raw ? normalizePhone(raw) : null;
    if (!raw) errors.phone = "PHONE_REQUIRED";
    else if (!value.phone) errors.phone = "PHONE_INVALID";
  }
  if (!partial) {
    value.email = str(data.email).toLowerCase();
    if (!value.email) errors.email = "EMAIL_REQUIRED";
    else if (!EMAIL_RE.test(value.email) || value.email.length > 254) errors.email = "EMAIL_INVALID";
  }
  if (want("address")) {
    value.address = str(data.address) || null;
    if (value.address && value.address.length > LIMITS.address) errors.address = "ADDRESS_INVALID";
  }
  if (want("vehicleType")) {
    value.vehicleType = str(data.vehicleType) || null;
    if (value.vehicleType && !VEHICLE_TYPES.includes(value.vehicleType)) errors.vehicleType = "VEHICLE_TYPE_INVALID";
  }
  if (want("vehicleNumber")) {
    value.vehicleNumber = str(data.vehicleNumber).toUpperCase().replace(/[\s-]/g, "") || null;
    if (value.vehicleNumber && !VEHICLE_RE.test(value.vehicleNumber)) errors.vehicleNumber = "VEHICLE_NUMBER_INVALID";
  }
  if (want("licenseNumber")) {
    value.licenseNumber = str(data.licenseNumber).toUpperCase().replace(/\s/g, "") || null;
    if (value.licenseNumber && !LICENSE_RE.test(value.licenseNumber)) errors.licenseNumber = "LICENSE_INVALID";
  }
  if (want("shopId") && data.shopId !== undefined && data.shopId !== "") {
    const shopId = optionalId(data.shopId);
    if (!isId(shopId)) errors.shopId = "SHOP_INVALID";
    else value.shopId = shopId;
  }
  if (partial && !Object.keys(value).length && !Object.keys(errors).length) errors.body = "UPDATE_EMPTY";
  return { value, errors };
};

export const createPartnerValidator = (data) => readPartner(data, { partial: false });
export const updatePartnerValidator = (data) => readPartner(data, { partial: true });

const pick = (data, field, list, code) => {
  const errors = {};
  const v = str(data[field]);
  if (!list.includes(v)) errors[field] = code;
  return { v, errors };
};

export const statusValidator = (data) => {
  const { v, errors } = pick(data, "status", ACCOUNT_STATUSES, "STATUS_INVALID");
  return { value: { status: v }, errors };
};

export const verificationValidator = (data) => {
  const { v, errors } = pick(data, "status", VERIFICATION, "VERIFICATION_INVALID");
  const note = str(data.note);
  if (note.length > LIMITS.note) errors.note = "TEXT_TOO_LONG";
  if (v === "REJECTED" && !note) errors.note = "REASON_REQUIRED";
  return { value: { status: v, note: note || null }, errors };
};

export const availabilityValidator = (data) => {
  const { v, errors } = pick(data, "availability", AVAILABILITY, "AVAILABILITY_INVALID");
  return { value: { availability: v }, errors };
};

export const assignValidator = (data) => {
  const errors = {};
  const partnerId = optionalId(data.partnerId);
  if (!isId(partnerId)) errors.partnerId = "PARTNER_INVALID";
  return { value: { partnerId }, errors };
};

export const deliveryStatusValidator = (data) => {
  const errors = {};
  const status = str(data.status);
  if (!["OUT_FOR_DELIVERY", "DELIVERED"].includes(status)) errors.status = "STATUS_INVALID";
  const note = str(data.note);
  if (note.length > LIMITS.note) errors.note = "TEXT_TOO_LONG";
  return { value: { status, note: note || null }, errors };
};

export const listQuery = (data) => {
  const errors = {};
  const search = str(data.search);
  if (search.length > 100) errors.search = "SEARCH_TOO_LONG";
  const opt = (field, list, code) => {
    const v = str(data[field]);
    if (v && !list.includes(v)) errors[field] = code;
    return v || null;
  };
  const shopId = optionalId(data.shopId);
  if (shopId !== null && !isId(shopId)) errors.shopId = "SHOP_INVALID";
  return {
    value: {
      search: search || null,
      status: opt("status", ACCOUNT_STATUSES, "STATUS_INVALID"),
      availability: opt("availability", AVAILABILITY, "AVAILABILITY_INVALID"),
      verification: opt("verification", VERIFICATION, "VERIFICATION_INVALID"),
      shopId,
      ...pageParams(data),
    },
    errors,
  };
};

export const ordersQuery = (data) => {
  const errors = {};
  const group = str(data.group);
  if (group && !["active", "delivered", "cancelled"].includes(group)) errors.group = "FILTER_INVALID";
  return { value: { group: group || null, ...pageParams(data) }, errors };
};

// ---------- assignment ----------
const readNote = (raw, field, errors, { required = false } = {}) => {
  const text = str(raw);
  if (!text && required) errors[field] = "REASON_REQUIRED";
  else if (text.length > 300) errors[field] = "TEXT_TOO_LONG";
  return text || null;
};

/** PUT /orders/:orderId/partner: { partnerId, note? } */
export const assignBodyValidator = (data) => {
  const errors = {};
  const partnerId = optionalId(data.partnerId);
  if (!isId(partnerId)) errors.partnerId = "PARTNER_INVALID";
  return { value: { partnerId, note: readNote(data.note, "note", errors) }, errors };
};

/** DELETE /orders/:orderId/partner?reason= */
export const unassignQuery = (data) => {
  const errors = {};
  return { value: { reason: readNote(data.reason, "reason", errors) }, errors };
};

/** POST /me/assignments/:id/reject: { reason } (zaroori) */
export const rejectValidator = (data) => {
  const errors = {};
  return { value: { reason: readNote(data.reason, "reason", errors, { required: true }) }, errors };
};

export const assignmentsQuery = (data) => {
  const errors = {};
  const id = (field, code) => {
    const v = optionalId(data[field]);
    if (v !== null && !isId(v)) errors[field] = code;
    return v;
  };
  const status = str(data.status);
  if (status && !ASSIGNMENT_STATUSES.includes(status)) errors.status = "STATUS_INVALID";
  const date = (field) => {
    const v = str(data[field]);
    if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) errors[field] = "DATE_INVALID";
    return v || null;
  };
  return {
    value: { orderId: id("orderId", "ORDER_INVALID"), partnerId: id("partnerId", "PARTNER_INVALID"), shopId: id("shopId", "SHOP_INVALID"), status: status || null, from: date("from"), to: date("to"), ...pageParams(data) },
    errors,
  };
};

export const boardQuery = (data) => {
  const errors = {};
  const shopId = optionalId(data.shopId);
  if (shopId !== null && !isId(shopId)) errors.shopId = "SHOP_INVALID";
  return { value: { shopId }, errors };
};

export const myAssignmentsQuery = (data) => {
  const errors = {};
  const status = str(data.status);
  if (status && !ASSIGNMENT_STATUSES.includes(status)) errors.status = "STATUS_INVALID";
  return { value: { status: status || null }, errors };
};

// ---------- tracking ----------
/** GPS point: lat / lng zaroori (jab maanga), accuracy / heading / speed hon to seema mein */
const readPoint = (data, errors, { required }) => {
  const num = (v) => (v === undefined || v === null || v === "" ? null : Number(v));
  const lat = num(data.lat);
  const lng = num(data.lng);
  if (lat === null && lng === null) {
    if (required) errors.location = "LOCATION_REQUIRED";
    return null;
  }
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
    errors.location = "LOCATION_INVALID";
    return null;
  }
  const opt = (field, max) => {
    const v = num(data[field]);
    if (v === null) return null;
    if (!Number.isFinite(v) || v < 0 || v > max) errors.location = "LOCATION_INVALID";
    return v;
  };
  return { lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6, accuracy: opt("accuracy", 100_000), heading: opt("heading", 360), speed: opt("speed", 100) };
};

/** POST /me/assignments/:id/status: { status, note?, reason? (FAILED par zaroori), lat?, lng?, accuracy? } */
export const trackingStatusValidator = (data) => {
  const errors = {};
  const status = str(data.status);
  if (!PARTNER_STATUS_CHOICES.includes(status)) errors.status = "STATUS_INVALID";
  const reason = str(data.reason) || null;
  if (status === "FAILED") {
    if (!reason) errors.reason = "FAILURE_REASON_REQUIRED";
    else if (!FAILURE_REASONS.includes(reason)) errors.reason = "FAILURE_REASON_INVALID";
  }
  const note = readNote(data.note, "note", errors, { required: status === "FAILED" && reason === "OTHER" });
  return { value: { status, note, reason: status === "FAILED" ? reason : null, point: readPoint(data, errors, { required: false }) }, errors };
};

/** PATCH /me/location-sharing: { enabled } */
export const locationSharingValidator = (data) => {
  const errors = {};
  if (typeof data.enabled !== "boolean") errors.enabled = "ENABLED_INVALID";
  return { value: { enabled: data.enabled === true }, errors };
};

/** POST /me/location, PUT /orders/:orderId/drop-location: { lat, lng, accuracy?, heading?, speed? } */
export const locationValidator = (data) => {
  const errors = {};
  return { value: readPoint(data, errors, { required: true }), errors };
};

// ---------- delivery proof ----------
/**
 * POST /me/assignments/:id/confirm (multipart): otp, receiverName, receiverRelation, receiverPhone?, note?,
 * locationConsent ("true") + lat / lng / accuracy (sirf sahmati par rakhe jaate hain), deviceTime? (ISO).
 * Files (photos, signature) upload middleware jaanchta hai.
 */
export const confirmDeliveryValidator = (data) => {
  const errors = {};
  const otp = str(data.otp);
  if (!otp) errors.otp = "OTP_REQUIRED";
  else if (!new RegExp(`^\\d{${otpLength()}}$`).test(otp)) errors.otp = "DELIVERY_OTP_FORMAT";
  const receiverName = str(data.receiverName);
  if (receiverName.length < 2 || receiverName.length > PROOF_LIMITS.receiverName) errors.receiverName = receiverName ? "NAME_INVALID" : "RECEIVER_REQUIRED";
  const receiverRelation = str(data.receiverRelation) || "SELF";
  if (!RECEIVER_RELATIONS.includes(receiverRelation)) errors.receiverRelation = "RELATION_INVALID";
  const rawPhone = str(data.receiverPhone);
  const receiverPhone = rawPhone ? normalizePhone(rawPhone) : null;
  if (rawPhone && !receiverPhone) errors.receiverPhone = "PHONE_INVALID";
  const note = str(data.note);
  if (note.length > PROOF_LIMITS.note) errors.note = "TEXT_TOO_LONG";
  const locationConsent = data.locationConsent === true || data.locationConsent === "true";
  const point = locationConsent ? readPoint(data, errors, { required: false }) : null;
  let deviceTime = null;
  if (str(data.deviceTime)) {
    const d = new Date(str(data.deviceTime));
    if (Number.isNaN(d.getTime())) errors.deviceTime = "DATE_INVALID";
    else deviceTime = d;
  }
  return { value: { otp, receiverName, receiverRelation, receiverPhone, note: note || null, point, deviceTime }, errors };
};
