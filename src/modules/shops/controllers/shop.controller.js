import * as shops from "../services/shop.service.js";

export const list = async (req, res) => {
  res.json({ success: true, ...(await shops.listShops(req.user, req.validated)) });
};

export const get = async (req, res) => {
  res.json({ success: true, shop: await shops.getShop(req.user, req.params.id) });
};

export const create = async (req, res) => {
  res.status(201).json({ success: true, shop: await shops.createShop(req.user, req.validated) });
};

export const update = async (req, res) => {
  res.json({ success: true, shop: await shops.updateShop(req.user, req.params.id, req.validated) });
};

export const updateStatus = async (req, res) => {
  res.json({ success: true, shop: await shops.setShopStatus(req.user, req.params.id, req.validated) });
};

export const customerApp = async (req, res) => {
  res.json({ success: true, ...(await shops.getCustomerApp(req.user, req.params.id)) });
};

export const setCustomerFeature = async (req, res) => {
  res.json({ success: true, ...(await shops.setCustomerFeature(req.user, req.params.id, req.params.key, req.validated.visible)) });
};

export const uploadLogo = async (req, res) => {
  res.json({ success: true, shop: await shops.uploadLogo(req.user, req.params.id, req.image) });
};

export const removeLogo = async (req, res) => {
  res.json({ success: true, shop: await shops.removeLogo(req.user, req.params.id) });
};
