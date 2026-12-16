import * as products from "../services/product.service.js";

const variantId = (req) => Number(req.params.variantId);

export const list = async (req, res) => {
  res.json({ success: true, ...(await products.listProducts(req.user, req.validated)) });
};

export const get = async (req, res) => {
  res.json({ success: true, product: await products.getProduct(req.user, req.params.id) });
};

export const create = async (req, res) => {
  res.status(201).json({ success: true, product: await products.createProduct(req.user, req.validated) });
};

export const update = async (req, res) => {
  res.json({ success: true, product: await products.updateProduct(req.user, req.params.id, req.validated) });
};

export const updateStatus = async (req, res) => {
  res.json({ success: true, product: await products.setProductStatus(req.user, req.params.id, req.validated.status) });
};

export const setShopPrice = async (req, res) => {
  res.json({ success: true, product: await products.setShopPrice(req.user, req.params.id, variantId(req), req.validated) });
};

export const clearShopPrice = async (req, res) => {
  res.json({ success: true, product: await products.clearShopPrice(req.user, req.params.id, variantId(req)) });
};

export const addImage = async (req, res) => {
  res.json({ success: true, product: await products.addImage(req.user, req.params.id, req.image, req.validated) });
};

export const updateImageMeta = async (req, res) => {
  res.json({ success: true, product: await products.updateImageMeta(req.user, req.params.id, Number(req.params.imageId), req.validated) });
};

export const removeImage = async (req, res) => {
  res.json({ success: true, product: await products.removeImage(req.user, req.params.id, Number(req.params.imageId)) });
};

export const makePrimaryImage = async (req, res) => {
  res.json({ success: true, product: await products.makePrimaryImage(req.user, req.params.id, Number(req.params.imageId)) });
};
