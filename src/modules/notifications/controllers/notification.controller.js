import * as s from "../services/notification.service.js";

export const list = async (req, res) => res.json({ success: true, ...(await s.listMine(req.user, req.validated)) });
export const count = async (req, res) => res.json({ success: true, ...(await s.unreadCount(req.user)) });
export const read = async (req, res) => res.json({ success: true, notification: await s.markRead(req.user, req.params.id) });
export const readAll = async (req, res) => res.json({ success: true, ...(await s.markAllRead(req.user)) });
