import * as users from "../services/users.service.js";

export const list = async (req, res) => {
  res.json({ success: true, ...(await users.listUsers(req.user, req.validated)) });
};

export const options = async (req, res) => {
  res.json({ success: true, ...(await users.getFormOptions(req.user)) });
};

export const get = async (req, res) => {
  res.json({ success: true, user: await users.getUser(req.user, req.params.id) });
};

export const create = async (req, res) => {
  res.status(201).json({ success: true, user: await users.createUser(req.user, req.validated) });
};

export const update = async (req, res) => {
  res.json({ success: true, user: await users.updateUser(req.user, req.params.id, req.validated) });
};

export const updateStatus = async (req, res) => {
  res.json({ success: true, user: await users.updateUserStatus(req.user, req.params.id, req.validated.status) });
};
