import * as s from "../services/notification.service.js";
import * as prefs from "../services/preference.service.js";
import * as tpl from "../services/template.service.js";
import * as outbox from "../services/dispatch.service.js";

export const list = async (req, res) => res.json({ success: true, ...(await s.listMine(req.user, req.validated)) });
export const count = async (req, res) => res.json({ success: true, ...(await s.unreadCount(req.user)) });
export const read = async (req, res) => res.json({ success: true, notification: await s.markRead(req.user, req.params.id) });
export const unread = async (req, res) => res.json({ success: true, notification: await s.markUnread(req.user, req.params.id) });
export const readAll = async (req, res) => res.json({ success: true, ...(await s.markAllRead(req.user, req.validated)) });

export const preferences = async (req, res) => res.json({ success: true, preferences: await prefs.getPreferences(req.user) });
export const updatePreferences = async (req, res) => res.json({ success: true, preferences: await prefs.updatePreferences(req.user, req.validated) });

export const templates = async (req, res) => res.json({ success: true, ...(await tpl.listTemplates(req.user)) });
export const saveTemplate = async (req, res) => res.json({ success: true, template: await tpl.saveTemplate(req.user, req.validated) });
export const setTemplateActive = async (req, res) => res.json({ success: true, template: await tpl.setActive(req.user, req.validated) });
export const resetTemplate = async (req, res) => res.json({ success: true, template: await tpl.resetTemplate(req.user, req.validated) });
export const previewTemplate = async (req, res) => res.json({ success: true, preview: await tpl.previewTemplate(req.user, req.validated) });

export const deliveries = async (req, res) => res.json({ success: true, ...(await outbox.listDeliveries(req.user, req.validated)) });
export const retryDelivery = async (req, res) => res.json({ success: true, delivery: await outbox.retryDelivery(req.user, req.params.id) });

export const twilioCallback = async (req, res) => res.json({ success: true, ...(await outbox.handleTwilioCallback(req.body || {}, req.get("x-twilio-signature"))) });
