import * as s from "../services/platform.service.js";

export const overview = async (req, res) => res.json({ success: true, overview: await s.overview() });
export const general = async (req, res) => res.json({ success: true, settings: await s.getGeneral() });
export const saveGeneral = async (req, res) => res.json({ success: true, settings: await s.saveGeneral(req.user, req.validated) });
export const modules = async (req, res) => res.json({ success: true, modules: await s.listModules() });
export const setModule = async (req, res) => res.json({ success: true, modules: await s.setModule(req.user, req.params.name, req.validated.enabled) });
export const shopModules = async (req, res) => res.json({ success: true, ...(await s.getShopModules(req.params.id)) });
export const setShopModule = async (req, res) => res.json({ success: true, ...(await s.setShopModule(req.params.id, req.params.name, req.validated.enabled)) });
export const plans = async (req, res) => res.json({ success: true, ...(await s.listPlans()) });
export const setPlan = async (req, res) => res.json({ success: true, shop: await s.setShopPlan(req.user, req.params.id, req.validated) });
export const announcements = async (req, res) => res.json({ success: true, ...(await s.listAnnouncements(req.validated)) });
export const announce = async (req, res) => res.status(201).json({ success: true, announcement: await s.sendAnnouncement(req.user, req.validated) });
