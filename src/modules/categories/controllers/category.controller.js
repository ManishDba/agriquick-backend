import * as categories from "../services/category.service.js";
import { optionalId, isId } from "../../../core/validation.js";

/** ?shopId= (sahi number ho tabhi) */
const queryShopId = (req) => {
  const id = optionalId(req.query.shopId);
  return isId(id) ? id : null;
};

// Sabke liye (login nahi): ?shopId= na ho to header wali shop (x-shop-id)
export const publicTree = async (req, res) => {
  res.json({ success: true, categories: await categories.getPublicTree(req.query.shopId ?? req.shopId) });
};

export const list = async (req, res) => {
  res.json({ success: true, ...(await categories.listCategories(req.user, req.validated)) });
};

export const tree = async (req, res) => {
  res.json({ success: true, ...(await categories.getTree(req.user, { shopId: queryShopId(req) })) });
};

export const get = async (req, res) => {
  res.json({ success: true, category: await categories.getCategory(req.user, req.params.id) });
};

export const create = async (req, res) => {
  res.status(201).json({ success: true, category: await categories.createCategory(req.user, req.validated) });
};

export const update = async (req, res) => {
  res.json({ success: true, category: await categories.updateCategory(req.user, req.params.id, req.validated) });
};

export const updateStatus = async (req, res) => {
  res.json({ success: true, category: await categories.setCategoryStatus(req.user, req.params.id, req.validated.status) });
};

export const remove = async (req, res) => {
  await categories.deleteCategory(req.user, req.params.id);
  res.json({ success: true });
};

export const uploadImage = async (req, res) => {
  res.json({ success: true, category: await categories.uploadImage(req.user, req.params.id, req.image) });
};

export const removeImage = async (req, res) => {
  res.json({ success: true, category: await categories.removeImage(req.user, req.params.id) });
};
