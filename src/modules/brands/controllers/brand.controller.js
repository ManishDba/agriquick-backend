import * as brands from "../services/brand.service.js";

// Sabke liye (login nahi): ?shopId= na ho to header wali shop (x-shop-id)
export const publicList = async (req, res) => {
  res.json({ success: true, brands: await brands.getPublicBrands(req.query.shopId ?? req.shopId) });
};

export const list = async (req, res) => {
  res.json({ success: true, ...(await brands.listBrands(req.user, req.validated)) });
};

export const get = async (req, res) => {
  res.json({ success: true, brand: await brands.getBrand(req.user, req.params.id) });
};

export const create = async (req, res) => {
  res.status(201).json({ success: true, brand: await brands.createBrand(req.user, req.validated) });
};

export const update = async (req, res) => {
  res.json({ success: true, brand: await brands.updateBrand(req.user, req.params.id, req.validated) });
};

export const updateStatus = async (req, res) => {
  res.json({ success: true, brand: await brands.setBrandStatus(req.user, req.params.id, req.validated.status) });
};

export const remove = async (req, res) => {
  await brands.deleteBrand(req.user, req.params.id);
  res.json({ success: true });
};

export const uploadLogo = async (req, res) => {
  res.json({ success: true, brand: await brands.uploadLogo(req.user, req.params.id, req.image) });
};

export const removeLogo = async (req, res) => {
  res.json({ success: true, brand: await brands.removeLogo(req.user, req.params.id) });
};
