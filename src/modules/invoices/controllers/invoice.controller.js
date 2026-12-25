import * as invoices from "../services/invoice.service.js";
import { buildInvoicePdf, buildInvoicesPdf } from "../services/invoicePdf.service.js";

const send = (res, invoice, status = 200) => res.status(status).json({ success: true, invoice });

export const list = async (req, res) => res.json({ success: true, ...(await invoices.listInvoices(req.user, req.validated)) });
export const get = async (req, res) => send(res, await invoices.getInvoice(req.user, req.params.id));
export const byOrder = async (req, res) => send(res, await invoices.getInvoiceByOrder(req.user, req.params.orderId));
// Pehle se tha: 200; naya bana: 201
export const generate = async (req, res) => {
  const { invoice, created } = await invoices.generateInvoice(req.user, req.validated);
  res.status(created ? 201 : 200).json({ success: true, invoice, created });
};

const sendPdf = (res, buffer, filename, download) => {
  res.set({
    "Content-Type": "application/pdf",
    "Content-Length": String(buffer.length),
    "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${filename}"`,
    "Cache-Control": "private, no-store",
  });
  res.send(buffer);
};

/** Filter ke saare bill ek PDF mein (shop admin apni shop, platform sab) */
export const bulkPdf = async (req, res) => {
  const list = await invoices.loadManyForPdf(req.user, req.validated);
  sendPdf(res, await buildInvoicesPdf(list), `invoices-${list.length}.pdf`, req.validated.download);
};

/** PDF: wahi pahunch ke niyam (getInvoice); file ka naam INV-26-27-00012.pdf */
export const pdf = async (req, res) => {
  const invoice = await invoices.loadForPdf(req.user, req.params.id);
  const buffer = await buildInvoicePdf(invoice);
  sendPdf(res, buffer, `${invoice.invoiceNumber.replace(/\//g, "-")}.pdf`, req.validated.download);
};
