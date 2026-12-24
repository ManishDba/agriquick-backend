import AppError from "../../../core/AppError.js";
import { createPdf, PDF_PAGE as PAGE, PDF_MUTED as MUTED, pdfRs as rs, pdfDate } from "../../../core/pdf.js";
import { amountInWords } from "../../invoices/services/invoiceMath.js";
import { Invoice } from "../../invoices/index.js";
import { Order } from "../../orders/index.js";
import { Shop } from "../../shops/index.js";
import { getPayment } from "./payment.service.js";

// Payment / refund receipt (PDF). Sirf SUCCESS records. Font/helpers: core/pdf.js.

const METHOD_LABEL = { CASH: "Cash", UPI: "UPI", CARD: "Card", ONLINE: "Online payment", BANK_TRANSFER: "Bank transfer", UDHAAR: "Udhaar (credit)" };

export const receiptFor = async (actor, id) => {
  const payment = await getPayment(actor, id); // pahunch ke niyam wahi
  if (payment.status !== "SUCCESS") throw new AppError("Receipt is available only for successful payments", 409, { code: "RECEIPT_NOT_AVAILABLE" });
  const [order, invoice] = await Promise.all([
    Order.findByPk(payment.order.id, { include: [{ model: Shop, as: "shop" }] }),
    Invoice.findOne({ where: { orderId: payment.order.id }, attributes: ["invoiceNumber"] }),
  ]);
  return { buffer: await buildReceiptPdf(payment, order, invoice), filename: `${payment.number}.pdf` };
};

const buildReceiptPdf = (payment, order, invoice) => {
  const refund = payment.type === "refund";
  const { doc, fonts, clean, done } = createPdf({ Title: `${refund ? "Refund" : "Payment"} receipt ${payment.number}`, Subject: `Order ${order.orderNumber}` });
  const shop = order.shop;
  const left = PAGE.margin;
  const width = PAGE.width - PAGE.margin * 2;
  const regular = (size = 10) => doc.font(fonts.regular).fontSize(size).fillColor("black");
  const bold = (size = 10) => doc.font(fonts.bold).fontSize(size).fillColor("black");

  bold(16).text(clean(shop.name), left, PAGE.margin, { width: width / 2 });
  regular(9).fillColor(MUTED);
  for (const line of [shop.address, [shop.city, shop.state, shop.pincode].filter(Boolean).join(", "), shop.phone && `Phone: ${shop.phone}`].filter(Boolean)) {
    doc.text(clean(line), { width: width / 2 });
  }
  if (shop.gstNumber) bold(9).text(`GSTIN: ${shop.gstNumber}`, { width: width / 2 });
  bold(18).text(refund ? "REFUND RECEIPT" : "PAYMENT RECEIPT", left + width / 2, PAGE.margin, { width: width / 2, align: "right" });

  let y = Math.max(doc.y, PAGE.margin + 70) + 16;
  doc.moveTo(left, y).lineTo(left + width, y).lineWidth(0.7).strokeColor("#BBBBBB").stroke();
  y += 16;

  const rows = [
    ["Receipt No.", payment.number],
    ["Date", pdfDate(payment.completedAt || payment.createdAt, true)],
    ["Order No.", order.orderNumber],
    ...(invoice ? [["Invoice No.", invoice.invoiceNumber]] : []),
    [refund ? "Refunded to" : "Received from", order.contactName],
    ["Mobile", order.contactPhone],
    ["Method", METHOD_LABEL[payment.method] || payment.method],
    ...(payment.transactionId ? [["Transaction ID", payment.transactionId]] : []),
    ...(refund && payment.refundOf ? [["Against payment", payment.refundOf.number]] : []),
    ...(payment.note ? [["Note", payment.note]] : []),
  ];
  for (const [label, value] of rows) {
    regular(10).fillColor(MUTED).text(label, left, y, { width: 140 });
    bold(10).text(clean(value), left + 140, y, { width: width - 140 });
    y = doc.y + 6;
  }

  y += 10;
  doc.rect(left, y, width, 64).fill("#F1F5F1");
  regular(10).fillColor(MUTED).text(refund ? "Amount refunded" : "Amount received", left + 14, y + 12);
  bold(22).text(rs(payment.amount), left + 14, y + 28, { width: width - 28 });
  y += 76;
  regular(10).text(amountInWords(payment.amount), left, y, { width });
  y = doc.y + 18;

  // Order ka hisaab abhi tak (is receipt ke baad)
  const returned = Number(order.returnTotal);
  const total = Number(order.grandTotal) - returned;
  const paid = Number(order.amountPaid);
  for (const [label, value] of [["Order total", rs(order.grandTotal)], ...(returned > 0 ? [["Goods returned", `- ${rs(returned)}`]] : []), ["Paid till now (after refunds)", rs(paid)], ["Balance due", rs(Math.max(0, total - paid))]]) {
    regular(10).fillColor(MUTED).text(label, left, y, { width: 220 });
    regular(10).text(value, left + 220, y, { width: 140, align: "right" });
    y += 16;
  }

  regular(8).fillColor(MUTED).text("This is a computer-generated receipt and does not need a signature.", left, PAGE.height - PAGE.margin - 20, { width, lineBreak: false });
  doc.end();
  return done;
};
