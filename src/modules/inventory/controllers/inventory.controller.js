import * as inventory from "../services/inventory.service.js";
import * as batch from "../services/batch.service.js";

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

export const batches = async (req, res) => res.json({ success: true, ...(await batch.listBatches(req.user, req.validated)) });
export const batchSummary = async (req, res) => res.json({ success: true, summary: await batch.batchSummary(req.user, req.validated) });
export const createBatch = async (req, res) => res.status(201).json({ success: true, batch: await batch.createBatch(req.user, variantId(req), req.validated) });
export const updateBatch = async (req, res) => res.json({ success: true, batch: await batch.updateBatch(req.user, req.params.batchId, req.validated) });

export const movements = async (req, res) => {
  res.json({ success: true, ...(await inventory.listMovements(req.user, req.validated)) });
};

export const getSettings = async (req, res) => {
  res.json({ success: true, settings: await inventory.getSettings(req.user, req.validated) });
};

export const updateSettings = async (req, res) => {
  res.json({ success: true, settings: await inventory.updateSettings(req.user, req.validated) });
};
