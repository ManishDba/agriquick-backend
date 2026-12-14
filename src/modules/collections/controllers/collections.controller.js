import * as history from "../services/history.service.js";
import * as dues from "../services/dues.service.js";
import * as reminders from "../services/reminder.service.js";
import { historyReportPdf, khataReceiptPdf } from "../services/pdf.service.js";

const sendPdf = (res, { buffer, filename }, download) => {
  res.set({
    "Content-Type": "application/pdf",
    "Content-Length": String(buffer.length),
    "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${filename}"`,
    "Cache-Control": "private, no-store",
  });
  res.send(buffer);
};

export const historyList = async (req, res) => res.json({ success: true, ...(await history.listHistory(req.user, req.validated)) });
export const historyReport = async (req, res) => sendPdf(res, await historyReportPdf(req.user, req.validated), req.validated.download);
export const khataReceipt = async (req, res) => sendPdf(res, await khataReceiptPdf(req.user, req.params.entryId), req.query.download === "1");
export const duesList = async (req, res) => res.json({ success: true, ...(await dues.getDues(req.user, req.validated)) });

export const settings = async (req, res) => res.json({ success: true, settings: await reminders.getSettings(req.user, req.validated) });
export const saveSettings = async (req, res) => res.json({ success: true, settings: await reminders.updateSettings(req.user, req.validated) });
export const preview = async (req, res) => res.json({ success: true, preview: await reminders.previewReminder(req.user, req.validated) });
export const send = async (req, res) => res.status(201).json({ success: true, ...(await reminders.sendManual(req.user, req.validated)) });
export const remindersList = async (req, res) => res.json({ success: true, ...(await reminders.listReminders(req.user, req.validated)) });
/** Twilio delivery callback: login nahi, signature se (form-urlencoded) */
export const twilioCallback = async (req, res) => res.json({ success: true, ...(await reminders.handleTwilioCallback(req.body || {}, req.get("x-twilio-signature"))) });
