import * as roles from "../services/roles.service.js";

export const list = async (req, res) => {
  res.json({ success: true, roles: await roles.listRoles() });
};

export const get = async (req, res) => {
  res.json({ success: true, role: await roles.getRole(req.params.id) });
};

export const create = async (req, res) => {
  res.status(201).json({ success: true, role: await roles.createRole(req.user, req.validated) });
};

export const update = async (req, res) => {
  res.json({ success: true, role: await roles.updateRole(req.user, req.params.id, req.validated) });
};

export const setPermissions = async (req, res) => {
  const role = await roles.setRolePermissions(req.user, req.params.id, req.validated.permissions);
  res.json({ success: true, role });
};

export const remove = async (req, res) => {
  await roles.deleteRole(req.user, req.params.id);
  res.json({ success: true });
};
