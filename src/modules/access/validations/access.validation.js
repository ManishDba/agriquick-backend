// Users / roles / permissions ke validators.
// Har validator: (data) => { value, errors }   errors = { field: "ERROR_CODE" }
// value mein sirf allowed fields jaati hain (extra fields chupchap hat jaati hain).
import { str, EMAIL_RE, normalizePhone, optionalId, isId, pageParams } from "../../../core/validation.js";

export const SCOPES = ["platform", "shop", "self"];
export const USER_STATUSES = ["active", "inactive", "blocked"];
const PERMISSION_RE = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;
const ROLE_KEY_RE = /^[A-Z][A-Z0-9_]{1,49}$/;
const GROUP_RE = /^[a-z][a-z0-9_]{0,49}$/;

const has = (data, field) => data[field] !== undefined;
const emptyUpdate = (value, errors) => {
  if (!Object.keys(value).length && !Object.keys(errors).length) errors.body = "UPDATE_EMPTY";
};

const checkName = (name, errors) => {
  if (name.length < 2 || name.length > 150) errors.name = "NAME_INVALID";
};

// Mobile: khaali = hatao (null). Warna ek hi roop (+91...) mein save.
const checkPhone = (raw, errors) => {
  if (!str(raw)) return null;
  const phone = normalizePhone(raw);
  if (!phone) errors.phone = "PHONE_INVALID";
  return phone;
};

const checkDescription = (raw, errors) => {
  const description = str(raw);
  if (description.length > 255) errors.description = "DESCRIPTION_TOO_LONG";
  return description || null;
};

// ---------- Users ----------

export const listUsersQueryValidator = (query) => {
  const errors = {};
  const search = str(query.search).slice(0, 100);
  const roleKey = str(query.roleKey).toUpperCase();
  const status = str(query.status);
  const shopId = optionalId(query.shopId);

  if (status && !USER_STATUSES.includes(status)) errors.status = "STATUS_INVALID";
  if (shopId !== null && !isId(shopId)) errors.shopId = "SHOP_INVALID";

  return {
    value: { search: search || undefined, roleKey: roleKey || undefined, status: status || undefined, shopId, ...pageParams(query) },
    errors,
  };
};

export const createUserValidator = (data) => {
  const errors = {};
  const name = str(data.name);
  const email = str(data.email).toLowerCase();
  const roleKey = str(data.roleKey).toUpperCase();
  const shopId = optionalId(data.shopId);

  checkName(name, errors);
  if (!email) errors.email = "EMAIL_REQUIRED";
  else if (!EMAIL_RE.test(email) || email.length > 254) errors.email = "EMAIL_INVALID";
  const phone = checkPhone(data.phone, errors);
  if (!roleKey) errors.roleKey = "ROLE_REQUIRED";
  if (shopId !== null && !isId(shopId)) errors.shopId = "SHOP_INVALID";

  return { value: { name, email, phone, roleKey, shopId }, errors };
};

/** Jo field bheji wahi badlegi. Email nahi badalta (wahi login ki pehchaan hai). */
export const updateUserValidator = (data) => {
  const errors = {};
  const value = {};

  if (has(data, "name")) {
    value.name = str(data.name);
    checkName(value.name, errors);
  }
  if (has(data, "phone")) value.phone = checkPhone(data.phone, errors);
  if (has(data, "roleKey")) {
    value.roleKey = str(data.roleKey).toUpperCase();
    if (!value.roleKey) errors.roleKey = "ROLE_REQUIRED";
  }
  if (has(data, "shopId")) {
    value.shopId = optionalId(data.shopId);
    if (value.shopId !== null && !isId(value.shopId)) errors.shopId = "SHOP_INVALID";
  }

  emptyUpdate(value, errors);
  return { value, errors };
};

export const userStatusValidator = (data) => {
  const errors = {};
  if (!USER_STATUSES.includes(data.status)) errors.status = "STATUS_INVALID";
  return { value: { status: data.status }, errors };
};

// ---------- Roles ----------

const permissionList = (raw, errors) => {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    errors.permissions = "PERMISSIONS_REQUIRED";
    return [];
  }
  return [...new Set(raw.map(str).filter(Boolean))];
};

export const createRoleValidator = (data) => {
  const errors = {};
  const key = str(data.key).toUpperCase();
  const name = str(data.name);
  const scope = str(data.scope);

  if (!ROLE_KEY_RE.test(key)) errors.key = "ROLE_KEY_INVALID";
  if (name.length < 2 || name.length > 100) errors.name = "NAME_INVALID";
  if (!SCOPES.includes(scope)) errors.scope = "SCOPE_INVALID";
  const description = checkDescription(data.description, errors);
  const permissions = permissionList(data.permissions, errors);

  return { value: { key, name, description, scope, permissions }, errors };
};

/** Key nahi badalti (code/config usi se role pehchante hain) */
export const updateRoleValidator = (data) => {
  const errors = {};
  const value = {};

  if (has(data, "name")) {
    value.name = str(data.name);
    if (value.name.length < 2 || value.name.length > 100) errors.name = "NAME_INVALID";
  }
  if (has(data, "description")) value.description = checkDescription(data.description, errors);
  if (has(data, "scope")) {
    value.scope = str(data.scope);
    if (!SCOPES.includes(value.scope)) errors.scope = "SCOPE_INVALID";
  }

  emptyUpdate(value, errors);
  return { value, errors };
};

export const rolePermissionsValidator = (data) => {
  const errors = {};
  if (!Array.isArray(data.permissions)) errors.permissions = "PERMISSIONS_REQUIRED";
  return { value: { permissions: permissionList(data.permissions, errors) }, errors };
};

// ---------- Permissions ----------

const checkGroup = (raw, errors) => {
  const group = str(raw).toLowerCase();
  if (group && !GROUP_RE.test(group)) errors.group = "GROUP_INVALID";
  return group || null;
};

export const createPermissionValidator = (data) => {
  const errors = {};
  const key = str(data.key).toLowerCase();
  if (!PERMISSION_RE.test(key) || key.length > 100) errors.key = "PERMISSION_KEY_INVALID";
  const description = checkDescription(data.description, errors);
  const group = checkGroup(data.group, errors);
  return { value: { key, description, group }, errors };
};

export const updatePermissionValidator = (data) => {
  const errors = {};
  const value = {};
  if (has(data, "description")) value.description = checkDescription(data.description, errors);
  if (has(data, "group")) {
    value.group = checkGroup(data.group, errors);
    if (!value.group) errors.group = "GROUP_INVALID";
  }
  emptyUpdate(value, errors);
  return { value, errors };
};
