import * as pos from "../services/pos.service.js";

export const config = async (req, res) => res.json({ success: true, config: await pos.getConfig(req.user, req.validated) });
export const products = async (req, res) => res.json({ success: true, ...(await pos.searchProducts(req.user, req.validated)) });
export const lookup = async (req, res) => res.json({ success: true, ...(await pos.lookupCode(req.user, req.validated)) });
export const linkBarcode = async (req, res) => res.json({ success: true, ...(await pos.linkScannedBarcode(req.user, req.validated)) });
export const quote = async (req, res) => res.json({ success: true, quote: await pos.quote(req.user, req.validated) });
// Wahi requestId dobara: 200 + pehla bill; naya: 201
export const createSale = async (req, res) => {
  const sale = await pos.createSale(req.user, req.validated);
  res.status(sale.duplicate ? 200 : 201).json({ success: true, ...sale });
};
export const getSale = async (req, res) => res.json({ success: true, ...(await pos.getSale(req.user, req.params.orderId)) });
