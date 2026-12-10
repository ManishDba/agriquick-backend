// Shop validators: (data) => { value, errors }   errors = { field: "ERROR_CODE" }
import { str, EMAIL_RE, normalizePhone, pageParams } from "../../../core/validation.js";

export const SHOP_STATUSES = ["active", "inactive"];
const PINCODE_RE = /^[1-9][0-9]{5}$/; // India: 6 ank, 0 se shuru nahi
// GSTIN: 2 ank (state) + PAN (5 akshar, 4 ank, 1 akshar) + 1 entity + Z + 1 check
const GST_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// Har field ka niyam. required = banate waqt zaroori (update mein khaali nahi kar sakte).
// clean: value saaf karo; check: sahi hai ya nahi; code: galat hone par error code
const FIELDS = {
  name: { required: true, max: 150, min: 2, code: "SHOP_NAME_INVALID" },
  ownerName: { required: true, max: 150, min: 2, code: "OWNER_NAME_INVALID" },
  phone: { required: true, clean: normalizePhone, code: "PHONE_INVALID" },
  email: { max: 254, clean: (v) => str(v).toLowerCase(), check: (v) => EMAIL_RE.test(v), code: "EMAIL_INVALID" },
  address: { required: true, max: 255, min: 3, code: "ADDRESS_INVALID" },
  city: { required: true, max: 100, min: 2, code: "CITY_INVALID" },
  state: { required: true, max: 100, min: 2, code: "STATE_INVALID" },
  pincode: { required: true, check: (v) => PINCODE_RE.test(v), code: "PINCODE_INVALID" },
  gstNumber: {
    clean: (v) => str(v).toUpperCase().replace(/\s/g, ""),
    check: (v) => GST_RE.test(v),
    code: "GST_INVALID",
  },
  slug: { max: 150, clean: (v) => str(v).toLowerCase(), check: (v) => SLUG_RE.test(v), code: "SLUG_INVALID" },
};

const REQUIRED_CODE = { name: "SHOP_NAME_REQUIRED" };

/** Ek field: khaali -> null; warna saaf + jaancha hua */
const readField = (field, raw, errors, { mustHave }) => {
  const rule = FIELDS[field];
  const text = str(raw);
  if (!text) {
    if (mustHave) errors[field] = REQUIRED_CODE[field] || `${rule.code.replace(/_INVALID$/, "")}_REQUIRED`;
    return null;
  }
  const value = rule.clean ? rule.clean(raw) : text;
  const tooShort = rule.min && value?.length < rule.min;
  const tooLong = rule.max && value?.length > rule.max;
  if (value === null || tooShort || tooLong || (rule.check && !rule.check(value))) {
    errors[field] = rule.code;
    return null;
  }
  return value;
};

export const createShopValidator = (data) => {
  const errors = {};
  const value = {};
  for (const [field, rule] of Object.entries(FIELDS)) {
    value[field] = readField(field, data[field], errors, { mustHave: Boolean(rule.required) });
  }
  if (!value.slug) delete value.slug; // naam se apne aap banega
  return { value, errors };
};

/** Jo field bheji wahi badlegi. Zaroori fields khaali nahi ki ja sakti; baaki "" se hat jaati hain. */
export const updateShopValidator = (data) => {
  const errors = {};
  const value = {};
  for (const [field, rule] of Object.entries(FIELDS)) {
    if (data[field] === undefined) continue;
    value[field] = readField(field, data[field], errors, { mustHave: Boolean(rule.required) || field === "slug" });
  }
  if (!Object.keys(value).length && !Object.keys(errors).length) errors.body = "UPDATE_EMPTY";
  return { value, errors };
};

export const shopStatusValidator = (data) => {
  const errors = {};
  if (!SHOP_STATUSES.includes(data.status)) errors.status = "STATUS_INVALID";
  return { value: { status: data.status }, errors };
};

export const listShopsQueryValidator = (query) => {
  const errors = {};
  const search = str(query.search).slice(0, 100);
  const status = str(query.status);
  if (status && !SHOP_STATUSES.includes(status)) errors.status = "STATUS_INVALID";
  return { value: { search: search || undefined, status: status || undefined, ...pageParams(query) }, errors };
};
