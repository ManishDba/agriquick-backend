// Dashboard validators: (data) => { value, errors }
import { str, optionalId, isId } from "../../../core/validation.js";
import { reportQuery } from "../../reports/validations/report.validation.js";
import { SIZES } from "../config/widgets.js";

/** Data: reports wale tareekh / group / shop filters (ek hi niyam) + widgets=a,b + shoppingShopId (customer ki wishlist) */
export const dataQuery = (data) => {
  const { value, errors } = reportQuery(data);
  const widgets = str(data.widgets) ? [...new Set(str(data.widgets).split(",").map((k) => k.trim()).filter(Boolean))] : null;
  if (widgets && (widgets.length > 30 || widgets.some((k) => !/^[a-zA-Z]{2,30}$/.test(k)))) errors.widgets = "WIDGET_NOT_AVAILABLE";
  const shoppingShopId = optionalId(data.shoppingShopId);
  if (shoppingShopId !== null && !isId(shoppingShopId)) errors.shoppingShopId = "INVALID_ID";
  return { value: { from: value.from, to: value.to, groupBy: value.groupBy, shopId: value.shopId, widgets, shoppingShopId }, errors };
};

/** { widgets: [{ key, visible, size }] } - kram = array ka kram */
export const layoutBody = (data) => {
  const errors = {};
  if (!Array.isArray(data.widgets) || data.widgets.length === 0 || data.widgets.length > 30) return { value: {}, errors: { widgets: "LAYOUT_INVALID" } };
  const seen = new Set();
  const widgets = data.widgets.map((w, i) => {
    const key = str(w?.key);
    if (!key || seen.has(key)) errors[`widgets.${i}`] = "LAYOUT_INVALID";
    seen.add(key);
    if (typeof w?.visible !== "boolean") errors[`widgets.${i}.visible`] = "LAYOUT_INVALID";
    if (w?.size !== undefined && !SIZES.includes(w.size)) errors[`widgets.${i}.size`] = "WIDGET_SIZE_INVALID";
    return { key, visible: w?.visible, size: w?.size };
  });
  return { value: { widgets }, errors };
};
