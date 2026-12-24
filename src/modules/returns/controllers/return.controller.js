import * as sales from "../services/salesReturn.service.js";
import * as purchases from "../services/purchaseReturn.service.js";
import { getSettings, saveSettings } from "../services/common.js";
import { salesReceiptPdf, purchaseReceiptPdf } from "../services/returnPdf.service.js";

const ok = (res, data, status = 200) => res.status(status).json({ success: true, ...data });
const pdf = (res, { buffer, filename }, download) => {
  res.set({
    "Content-Type": "application/pdf",
    "Content-Length": String(buffer.length),
    "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${filename}"`,
    "Cache-Control": "private, no-store",
  });
  res.send(buffer);
};

export const settings = async (req, res) => ok(res, { settings: await getSettings(req.user, req.validated.shopId) });
export const updateSettings = async (req, res) => ok(res, { settings: await saveSettings(req.user, req.validated) });

export const salesSources = async (req, res) => ok(res, await sales.listSources(req.user, req.validated));
export const salesSource = async (req, res) => ok(res, { source: await sales.getSource(req.user, req.validated) });
export const listSales = async (req, res) => ok(res, await sales.listSalesReturns(req.user, req.validated));
export const getSales = async (req, res) => ok(res, { return: await sales.getSalesReturn(req.user, req.params.id) });
// Wahi requestId dobara: 200 + pehli wapsi (duplicate: true); nayi: 201
export const createSales = async (req, res) => {
  const result = await sales.createSalesReturn(req.user, req.validated);
  ok(res, result, result.duplicate ? 200 : 201);
};
export const confirmRefund = async (req, res) => ok(res, { return: await sales.confirmRefund(req.user, req.params.id, req.validated) });
export const retryRefund = async (req, res) => ok(res, { return: await sales.retryRefund(req.user, req.params.id, req.validated) });
export const syncRefund = async (req, res) => ok(res, { return: await sales.syncRefund(req.user, req.params.id) });
export const salesReceipt = async (req, res) => pdf(res, await salesReceiptPdf(req.user, req.params.id), req.query.download === "1");

export const purchaseSources = async (req, res) => ok(res, await purchases.listSources(req.user, req.validated));
export const purchaseSource = async (req, res) => ok(res, { source: await purchases.getSource(req.user, req.params.id) });
export const listPurchases = async (req, res) => ok(res, await purchases.listPurchaseReturns(req.user, req.validated));
export const getPurchase = async (req, res) => ok(res, { return: await purchases.getPurchaseReturn(req.user, req.params.id) });
export const createPurchase = async (req, res) => {
  const result = await purchases.createPurchaseReturn(req.user, req.validated);
  ok(res, result, result.duplicate ? 200 : 201);
};
export const purchaseReceipt = async (req, res) => pdf(res, await purchaseReceiptPdf(req.user, req.params.id), req.query.download === "1");
