import * as s from "../services/dashboard.service.js";
import { getSetupGuide } from "../services/setup.service.js";

export const data = async (req, res) => {
  res.set("Cache-Control", "private, no-store");
  res.json({ success: true, ...(await s.getDashboard(req.user, req.validated)) });
};
export const layout = async (req, res) => res.json({ success: true, layout: await s.getLayout(req.user) });
export const saveLayout = async (req, res) => res.json({ success: true, layout: await s.saveLayout(req.user, req.validated) });
export const resetLayout = async (req, res) => res.json({ success: true, layout: await s.resetLayout(req.user) });
export const setup = async (req, res) => {
  res.set("Cache-Control", "private, no-store");
  res.json({ success: true, guide: await getSetupGuide(req.user) });
};
