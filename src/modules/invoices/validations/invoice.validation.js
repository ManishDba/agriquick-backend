// Invoice validators: (data) => { value, errors }
import { str, optionalId, isId, pageParams, parseDate } from "../../../core/validation.js";
import { INVOICE_STATUSES, SUPPLY_TYPES } from "../config/invoice.options.js";

/** POST /invoices: { orderId } (purane confirm order ka bill) */
export const generateValidator = (data) => {
  const errors = {};
  const orderId = optionalId(data.orderId);
  if (!isId(orderId)) errors.orderId = "ORDER_INVALID";
  return { value: { orderId }, errors };
};

/** GET /invoices: khoj (invoice/order no., khareedar naam/mobile), status, supply, tareekh, shop (platform) */
export const listInvoicesQuery = (data) => {
  const errors = {};
  const search = str(data.search);
  if (search.length > 100) errors.search = "SEARCH_TOO_LONG";
  const status = str(data.status);
  if (status && !INVOICE_STATUSES.includes(status)) errors.status = "STATUS_INVALID";
  const supplyType = str(data.supplyType);
  if (supplyType && !SUPPLY_TYPES.includes(supplyType)) errors.supplyType = "SUPPLY_TYPE_INVALID";
  const from = data.from ? parseDate(data.from) : null;
  if (data.from && !from) errors.from = "DATE_INVALID";
  const to = data.to ? parseDate(data.to) : null;
  if (data.to && !to) errors.to = "DATE_INVALID";
  const shopId = optionalId(data.shopId);
  if (shopId !== null && !isId(shopId)) errors.shopId = "SHOP_INVALID";
  const { page, limit } = pageParams(data);
  return { value: { search: search || null, status: status || null, supplyType: supplyType || null, from, to, shopId, page, limit }, errors };
};

/** GET /invoices/pdf: list wale hi filters (page/limit ka matlab nahi) + download */
export const bulkPdfQuery = (data) => {
  const { value, errors } = listInvoicesQuery({ ...data, page: undefined, limit: undefined });
  return { value: { ...value, ...pdfQuery(data).value }, errors };
};

/** GET /invoices/:id/pdf?download=1 -> attachment (warna browser mein khule / print) */
export const pdfQuery = (data) => ({ value: { download: data.download === "1" || data.download === "true" }, errors: {} });
