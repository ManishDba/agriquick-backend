// Table jaise field niyam (shops, suppliers, aage customers...) aur unhe padhne wala helper.
//   rule = { required?, min?, max?, clean?(raw) -> value|null, check?(value) -> bool, code, requiredCode? }
//   khaali -> null (required ho to "<CODE>_REQUIRED"); galat -> rule.code
import { str, EMAIL_RE, normalizePhone } from "./validation.js";

const PINCODE_RE = /^[1-9][0-9]{5}$/; // India: 6 ank, 0 se shuru nahi
// GSTIN: 2 ank (state) + PAN (5 akshar, 4 ank, 1 akshar) + 1 entity + Z + 1 check
const GST_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/** Contact + pata + GST: shops aur suppliers dono ke (required har module khud tay kare) */
export const CONTACT_RULES = {
  phone: { clean: normalizePhone, code: "PHONE_INVALID" },
  email: { max: 254, clean: (v) => str(v).toLowerCase(), check: (v) => EMAIL_RE.test(v), code: "EMAIL_INVALID" },
  address: { max: 255, min: 3, code: "ADDRESS_INVALID" },
  city: { max: 100, min: 2, code: "CITY_INVALID" },
  state: { max: 100, min: 2, code: "STATE_INVALID" },
  pincode: { check: (v) => PINCODE_RE.test(v), code: "PINCODE_INVALID" },
  gstNumber: { clean: (v) => str(v).toUpperCase().replace(/\s/g, ""), check: (v) => GST_RE.test(v), code: "GST_INVALID" },
};

/** CONTACT_RULES mein se kuch fields "required" bana do: required(CONTACT_RULES, ["phone", "city"]) */
export const withRequired = (rules, fields) =>
  Object.fromEntries(Object.entries(rules).map(([k, r]) => [k, fields.includes(k) ? { ...r, required: true } : r]));

/** Ek field: khaali -> null; warna saaf + jaancha hua */
export const readField = (field, rule, raw, errors, { mustHave }) => {
  // Number bhi value hai (jaise opening balance 1250); baaki sirf text
  const text = typeof raw === "number" ? String(raw) : str(raw);
  if (!text) {
    if (mustHave) errors[field] = rule.requiredCode || `${rule.code.replace(/_INVALID$/, "")}_REQUIRED`;
    return null;
  }
  const value = rule.clean ? rule.clean(text) : text;
  const tooShort = rule.min && value?.length < rule.min;
  const tooLong = rule.max && value?.length > rule.max;
  if (value === null || tooShort || tooLong || (rule.check && !rule.check(value))) {
    errors[field] = rule.code;
    return null;
  }
  return value;
};

/**
 * Poora rule-set padho.
 *   create (partial: false): har field; required khaali -> error
 *   update (partial: true):  sirf bheji gayi fields; required ko khaali nahi kar sakte; khaali update -> UPDATE_EMPTY
 */
export const readFields = (data, rules, { partial = false, alwaysRequired = [] } = {}) => {
  const errors = {};
  const value = {};
  for (const [field, rule] of Object.entries(rules)) {
    if (partial && data[field] === undefined) continue;
    value[field] = readField(field, rule, data[field], errors, {
      mustHave: Boolean(rule.required) || (partial && alwaysRequired.includes(field)),
    });
  }
  if (partial && !Object.keys(value).length && !Object.keys(errors).length) errors.body = "UPDATE_EMPTY";
  return { value, errors };
};
