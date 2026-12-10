import * as inventory from "../services/inventory.service.js";

const variantId = (req) => req.params.variantId;

export const list = async (req, res) => {
  res.json({ success: true, ...(await inventory.listStock(req.user, req.validated)) });
};

export const summary = async (req, res) => {
  res.json({ success: true, summary: await inventory.getSummary(req.user, req.validated) });
};

export const get = async (req, res) => {
  res.json({ success: true, item: await inventory.getStockItem(req.user, variantId(req), req.validated) });
};

export const move = async (req, res) => {
  res.status(201).json({ success: true, item: await inventory.recordMovement(req.user, variantId(req), req.validated) });
};

export const setMinStock = async (req, res) => {
  res.json({ success: true, item: await inventory.setMinStock(req.user, variantId(req), req.validated) });
};

export const movements = async (req, res) => {
  res.json({ success: true, ...(await inventory.listMovements(req.user, req.validated)) });
};

export const getSettings = async (req, res) => {
  res.json({ success: true, settings: await inventory.getSettings(req.user, req.validated) });
};

export const updateSettings = async (req, res) => {
  res.json({ success: true, settings: await inventory.updateSettings(req.user, req.validated) });
};
