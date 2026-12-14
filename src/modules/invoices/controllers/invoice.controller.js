import * as invoices from "../services/invoice.service.js";
import { buildInvoicePdf } from "../services/invoicePdf.service.js";

const send = (res, invoice, status = 200) => res.status(status).json({ success: true, invoice });

export const list = async (req, res) => res.json({ success: true, ...(await invoices.listInvoices(req.user, req.validated)) });
export const get = async (req, res) => send(res, await invoices.getInvoice(req.user, req.params.id));
export const byOrder = async (req, res) => send(res, await invoices.getInvoiceByOrder(req.user, req.params.orderId));
// Pehle se tha: 200; naya bana: 201
export const generate = async (req, res) => {
  const { invoice, created } = await invoices.generateInvoice(req.user, req.validated);
  res.status(created ? 201 : 200).json({ success: true, invoice, created });
};

/** PDF: wahi pahunch ke niyam (getInvoice); file ka naam INV-26-27-00012.pdf */
export const pdf = async (req, res) => {
  const invoice = await invoices.loadForPdf(req.user, req.params.id);
  const buffer = await buildInvoicePdf(invoice);
  const filename = `${invoice.invoiceNumber.replace(/\//g, "-")}.pdf`;
  res.set({
    "Content-Type": "application/pdf",
    "Content-Length": String(buffer.length),
    "Content-Disposition": `${req.validated.download ? "attachment" : "inline"}; filename="${filename}"`,
    "Cache-Control": "private, no-store",
  });
  res.send(buffer);
};
