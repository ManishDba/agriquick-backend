import { reportPdf } from "../../reports/services/export.service.js";
import { auditForExport } from "./audit.service.js";

// Audit log export: CSV (Excel mein khulta, formula injection se bachav) + PDF (reports wala PDF banane wala).
// Sirf list ke field (purane / naye value nahi - wo details screen par).

const COLUMNS = [
  { key: "time", label: "Time", type: "text" },
  { key: "userLabel", label: "User", type: "text" },
  { key: "role", label: "Role", type: "text" },
  { key: "shopId", label: "Shop", type: "text" },
  { key: "action", label: "Action", type: "text" },
  { key: "module", label: "Module", type: "text" },
  { key: "record", label: "Record", type: "text" },
  { key: "summary", label: "Details", type: "text" },
  { key: "ip", label: "IP", type: "text" },
];

const time = (d) => new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "medium", timeZone: "Asia/Kolkata" }).format(new Date(d));
const flat = (r) => ({ ...r, time: time(r.createdAt), userLabel: r.user ? `${r.user.name || ""} (#${r.user.id})` : "System / guest", role: r.user?.role || "", record: r.entity ? `${r.entity}${r.recordId ? ` #${r.recordId}` : ""}` : "" });

/** CSV cell: quotes + "=,+,-,@" se shuru ho to aage ' (spreadsheet formula na chale) */
const csvCell = (v) => {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export const exportAudit = async (actor, { format, ...filters }) => {
  const { rows, truncated } = await auditForExport(actor, filters);
  const list = rows.map(flat);
  const stamp = new Date().toISOString().slice(0, 10);
  if (format === "csv") {
    const lines = [COLUMNS.map((c) => csvCell(c.label)).join(","), ...list.map((r) => COLUMNS.map((c) => csvCell(r[c.key])).join(","))];
    if (truncated) lines.push(csvCell(`Only first ${rows.length} rows. Narrow the filters for more.`));
    return { buffer: Buffer.from(`﻿${lines.join("\r\n")}`, "utf8"), contentType: "text/csv; charset=utf-8", filename: `agriquick-audit-${stamp}.csv` };
  }
  const meta = { from: filters.from, to: filters.to, shopName: filters.shopId ? `Shop #${filters.shopId}` : actor.role.scope === "platform" ? null : `Shop #${actor.shopId}`, platform: actor.role.scope === "platform" };
  const buffer = await reportPdf("audit", { meta, tables: [{ name: truncated ? `Audit log (first ${rows.length})` : "Audit log", columns: COLUMNS, rows: list }] });
  return { buffer, contentType: "application/pdf", filename: `agriquick-audit-${stamp}.pdf` };
};
