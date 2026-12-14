import * as s from "../services/complaint.service.js";

export const list = async (req, res) => res.json({ success: true, ...(await s.listComplaints(req.user, req.validated)) });
export const get = async (req, res) => res.json({ success: true, complaint: await s.getComplaint(req.user, req.params.id) });
export const create = async (req, res) => res.status(201).json({ success: true, complaint: await s.createComplaint(req.user, req.validated) });
export const message = async (req, res) => res.json({ success: true, complaint: await s.addMessage(req.user, req.params.id, req.validated) });
export const update = async (req, res) => res.json({ success: true, complaint: await s.updateComplaint(req.user, req.params.id, req.validated) });
