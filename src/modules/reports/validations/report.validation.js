// Reports validators: (data) => { value, errors }
import { str, parseDate, parseAmount, optionalId, isId, pageParams } from "../../../core/validation.js";
import { daysBetween } from "../../khata/services/khataMath.js";
import { todayInIndia, addDays } from "../services/scope.js";
import { GROUP_BY, MAX_RANGE_DAYS, DEFAULT_RANGE_DAYS, EXPORT_FORMATS, REPORTS, EXPENSE_CATEGORIES, EXPENSE_METHODS, EXPENSE_LIMITS } from "../config/report.options.js";
import { PAYMENT_METHODS } from "../../payments/config/payment.options.js";

const readId = (data, field, errors) => {
  const id = optionalId(data[field]);
  if (id !== null && !isId(id)) errors[field] = "INVALID_ID";
  return id;
};

/** Sab reports: from / to (IST din; default pichhle 30 din), shopId, groupBy, aur report ke filters */
export const reportQuery = (data) => {
  const errors = {};
  const today = todayInIndia();
  const to = data.to ? parseDate(data.to) : today;
  if (!to) errors.to = "DATE_INVALID";
  const from = data.from ? parseDate(data.from) : to && addDays(to, -(DEFAULT_RANGE_DAYS - 1));
  if (!from) errors.from = "DATE_INVALID";
  if (from && to && from > to) errors.from = "RANGE_INVALID";
  else if (from && to && daysBetween(from, to) > MAX_RANGE_DAYS) errors.from = "RANGE_TOO_LONG";
  const groupBy = str(data.groupBy) || "day";
  if (!GROUP_BY.includes(groupBy)) errors.groupBy = "GROUP_BY_INVALID";
  const sort = str(data.sort) || null;
  if (sort && !["revenue", "quantity", "profit", "purchases", "orders", "udhar"].includes(sort)) errors.sort = "SORT_INVALID";
  const method = str(data.method) || null;
  if (method && !PAYMENT_METHODS.includes(method)) errors.method = "METHOD_INVALID";
  const search = str(data.search).slice(0, 100) || null;
  const { page, limit } = pageParams(data, { defaultLimit: 20, maxLimit: 200 });
  return {
    value: { from, to, groupBy, sort, method, search, page, limit, shopId: readId(data, "shopId", errors), categoryId: readId(data, "categoryId", errors), partnerId: readId(data, "partnerId", errors) },
    errors,
  };
};

export const exportParams = (data) => {
  const errors = {};
  if (!REPORTS.includes(data.report)) errors.report = "REPORT_INVALID";
  return { value: { report: data.report }, errors };
};

export const exportQuery = (data) => {
  const { value, errors } = reportQuery(data);
  const format = str(data.format) || "pdf";
  if (!EXPORT_FORMATS.includes(format)) errors.format = "FORMAT_INVALID";
  return { value: { ...value, format, download: data.download === "1" || data.download === "true" || format === "xlsx", limit: 5000, page: 1 }, errors };
};

// ---------- kharche ----------
const readExpense = (data, { partial }) => {
  const errors = {};
  const value = {};
  const want = (f) => !partial || data[f] !== undefined;
  if (want("expenseDate")) {
    value.expenseDate = data.expenseDate ? parseDate(data.expenseDate) : partial ? null : todayInIndia();
    if (!value.expenseDate) errors.expenseDate = "DATE_INVALID";
    else if (value.expenseDate > todayInIndia()) errors.expenseDate = "DATE_IN_FUTURE";
  }
  if (want("category")) {
    value.category = str(data.category);
    if (!EXPENSE_CATEGORIES.includes(value.category)) errors.category = value.category ? "EXPENSE_CATEGORY_INVALID" : "EXPENSE_CATEGORY_REQUIRED";
  }
  if (want("amount")) {
    value.amount = parseAmount(data.amount);
    if (value.amount === null) errors.amount = data.amount === undefined || data.amount === "" ? "AMOUNT_REQUIRED" : "AMOUNT_INVALID";
    else if (value.amount <= 0 || value.amount > EXPENSE_LIMITS.amount) errors.amount = "AMOUNT_INVALID";
  }
  if (want("method")) {
    value.method = str(data.method) || "CASH";
    if (!EXPENSE_METHODS.includes(value.method)) errors.method = "METHOD_INVALID";
  }
  if (want("description")) {
    value.description = str(data.description);
    if (!value.description) errors.description = "DESCRIPTION_REQUIRED";
    else if (value.description.length > EXPENSE_LIMITS.description) errors.description = "DESCRIPTION_TOO_LONG";
  }
  for (const [f, max] of [["reference", EXPENSE_LIMITS.reference], ["note", EXPENSE_LIMITS.note]]) {
    if (want(f)) {
      value[f] = str(data[f]) || null;
      if (value[f] && value[f].length > max) errors[f] = "TEXT_TOO_LONG";
    }
  }
  return { value, errors };
};

export const createExpenseValidator = (data) => {
  const { value, errors } = readExpense(data, { partial: false });
  const shopId = optionalId(data.shopId);
  if (shopId !== null && !isId(shopId)) errors.shopId = "INVALID_ID";
  return { value: { ...value, shopId }, errors };
};

export const updateExpenseValidator = (data) => {
  const { value, errors } = readExpense(data, { partial: true });
  if (!Object.keys(value).length && !Object.keys(errors).length) errors.amount = "NOTHING_TO_UPDATE";
  return { value, errors };
};

export const expenseListQuery = (data) => {
  const errors = {};
  const category = str(data.category) || null;
  if (category && !EXPENSE_CATEGORIES.includes(category)) errors.category = "EXPENSE_CATEGORY_INVALID";
  const from = data.from ? parseDate(data.from) : null;
  const to = data.to ? parseDate(data.to) : null;
  if (data.from && !from) errors.from = "DATE_INVALID";
  if (data.to && !to) errors.to = "DATE_INVALID";
  const shopId = optionalId(data.shopId);
  if (shopId !== null && !isId(shopId)) errors.shopId = "INVALID_ID";
  return { value: { category, from, to, shopId, search: str(data.search).slice(0, 100) || null, ...pageParams(data, { defaultLimit: 20, maxLimit: 100 }) }, errors };
};
