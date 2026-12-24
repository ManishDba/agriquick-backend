// Shop validators: (data) => { value, errors }   errors = { field: "ERROR_CODE" }
// Contact/pata/GST ke niyam core/fields.js se (suppliers bhi wahi use karte hain).
import { str, pageParams } from "../../../core/validation.js";
import { CONTACT_RULES, withRequired, readFields } from "../../../core/fields.js";

export const SHOP_STATUSES = ["active", "inactive", "suspended"];
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// required = banate waqt zaroori (update mein khaali nahi kar sakte)
const RULES = {
  name: { required: true, max: 150, min: 2, code: "SHOP_NAME_INVALID", requiredCode: "SHOP_NAME_REQUIRED" },
  ownerName: { required: true, max: 150, min: 2, code: "OWNER_NAME_INVALID" },
  ...withRequired(CONTACT_RULES, ["phone", "address", "city", "state", "pincode"]),
  slug: { max: 150, clean: (v) => str(v).toLowerCase(), check: (v) => SLUG_RE.test(v), code: "SLUG_INVALID" },
};

export const createShopValidator = (data) => {
  const { value, errors } = readFields(data, RULES);
  if (!value.slug) delete value.slug; // naam se apne aap banega
  return { value, errors };
};

/** Jo field bheji wahi badlegi. Zaroori fields (aur slug) khaali nahi ki ja sakti; baaki "" se hat jaati hain. */
export const updateShopValidator = (data) => readFields(data, RULES, { partial: true, alwaysRequired: ["slug"] });

/** { status, reason } - suspend par wajah zaroori (shop ko dikhti hai) */
export const shopStatusValidator = (data) => {
  const errors = {};
  if (!SHOP_STATUSES.includes(data.status)) errors.status = "STATUS_INVALID";
  const reason = str(data.reason) || null;
  if (data.status === "suspended" && !reason) errors.reason = "STATUS_REASON_REQUIRED";
  else if (reason && reason.length > 300) errors.reason = "STATUS_REASON_TOO_LONG";
  return { value: { status: data.status, reason }, errors };
};

/** { visible: true | false } */
export const customerFeatureValidator = (data) => (typeof data.visible === "boolean" ? { value: { visible: data.visible }, errors: {} } : { value: {}, errors: { visible: "VALUE_INVALID" } });

export const listShopsQueryValidator = (query) => {
  const errors = {};
  const search = str(query.search).slice(0, 100);
  const status = str(query.status);
  if (status && !SHOP_STATUSES.includes(status)) errors.status = "STATUS_INVALID";
  return { value: { search: search || undefined, status: status || undefined, ...pageParams(query) }, errors };
};
