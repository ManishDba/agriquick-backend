import * as s from "../services/audit.service.js";
import { exportAudit } from "../services/export.service.js";

const noStore = (res) => res.set("Cache-Control", "private, no-store");

export const list = async (req, res) => {
  noStore(res);
  res.json({ success: true, ...(await s.listAudit(req.user, req.validated)) });
};
export const get = async (req, res) => {
  noStore(res);
  res.json({ success: true, log: await s.getAudit(req.user, req.params.id) });
};
export const exportLogs = async (req, res) => {
  const file = await exportAudit(req.user, req.validated);
  res.set({ "Content-Type": file.contentType, "Content-Length": String(file.buffer.length), "Content-Disposition": `attachment; filename="${file.filename}"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
  res.send(file.buffer);
};
