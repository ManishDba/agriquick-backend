import * as suppliers from "../services/supplier.service.js";

export const list = async (req, res) => {
  res.json({ success: true, ...(await suppliers.listSuppliers(req.user, req.validated)) });
};

export const get = async (req, res) => {
  res.json({ success: true, supplier: await suppliers.getSupplier(req.user, req.params.id) });
};

export const create = async (req, res) => {
  res.status(201).json({ success: true, supplier: await suppliers.createSupplier(req.user, req.validated) });
};

export const update = async (req, res) => {
  res.json({ success: true, supplier: await suppliers.updateSupplier(req.user, req.params.id, req.validated) });
};

export const updateStatus = async (req, res) => {
  res.json({ success: true, supplier: await suppliers.setSupplierStatus(req.user, req.params.id, req.validated.status) });
};

export const transactions = async (req, res) => {
  res.json({ success: true, ...(await suppliers.listTransactions(req.user, req.params.id, req.validated)) });
};
