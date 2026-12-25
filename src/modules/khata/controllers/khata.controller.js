import * as khata from "../services/khata.service.js";
import * as online from "../services/khataOnline.service.js";
import { statementPdf } from "../services/statementPdf.service.js";

const sendAccount = (res, account, status = 200) => res.status(status).json({ success: true, account });

export const summary = async (req, res) => res.json({ success: true, summary: await khata.getSummary(req.user, req.validated) });
export const customers = async (req, res) => res.json({ success: true, customers: await khata.searchCustomers(req.user, req.validated) });
export const list = async (req, res) => res.json({ success: true, ...(await khata.listAccounts(req.user, req.validated)) });
export const get = async (req, res) => sendAccount(res, await khata.getAccount(req.user, req.params.id));
export const create = async (req, res) => sendAccount(res, await khata.createAccount(req.user, req.validated), 201);
export const update = async (req, res) => sendAccount(res, await khata.updateAccount(req.user, req.params.id, req.validated));
export const entries = async (req, res) => res.json({ success: true, ...(await khata.listEntries(req.user, req.params.id, req.validated)) });
// Wahi requestId dobara: 200 + pehli entry (duplicate: true); nayi: 201
export const addEntry = async (req, res) => {
  const result = await khata.addEntry(req.user, req.params.id, req.validated);
  res.status(result.duplicate ? 200 : 201).json({ success: true, ...result });
};
export const reverse = async (req, res) => res.status(201).json({ success: true, ...(await khata.reverseEntry(req.user, req.params.entryId, req.validated)) });
export const payOnline = async (req, res) => res.json({ success: true, ...(await online.startKhataPayment(req.user, req.params.id, req.validated)) });
export const verifyOnline = async (req, res) => res.json({ success: true, payment: await online.verifyKhataPayment(req.user, req.validated) });
export const failOnline = async (req, res) => res.json({ success: true, payment: await online.failKhataPayment(req.user, req.params.paymentId, req.validated) });
export const mockOnline = async (req, res) => res.json({ success: true, payment: await online.mockCompleteKhata(req.user, req.validated) });
export const statement = async (req, res) => {
  const { buffer, filename } = await statementPdf(req.user, req.params.id, req.validated);
  res.set({
    "Content-Type": "application/pdf",
    "Content-Length": String(buffer.length),
    "Content-Disposition": `${req.validated.download ? "attachment" : "inline"}; filename="${filename}"`,
    "Cache-Control": "private, no-store",
  });
  res.send(buffer);
};
