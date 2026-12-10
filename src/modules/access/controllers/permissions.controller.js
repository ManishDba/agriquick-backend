import * as permissions from "../services/permissions.service.js";

export const list = async (req, res) => {
  res.json({ success: true, permissions: await permissions.listPermissions() });
};

export const create = async (req, res) => {
  res.status(201).json({ success: true, permission: await permissions.createPermission(req.user, req.validated) });
};

export const update = async (req, res) => {
  const permission = await permissions.updatePermission(req.user, req.params.id, req.validated);
  res.json({ success: true, permission });
};

export const remove = async (req, res) => {
  await permissions.deletePermission(req.user, req.params.id);
  res.json({ success: true });
};
