import AppError from "../../../core/AppError.js";
import { createPdf, PDF_PAGE as PAGE, PDF_MUTED as MUTED, pdfNum as num, pdfRs as rs, pdfDate } from "../../../core/pdf.js";
import { amountInWords } from "../../invoices/services/invoiceMath.js";
import { KhataEntry, KhataAccount } from "../../khata/models/index.js";
import { Shop } from "../../shops/index.js";
import { isPlatform } from "../../authentication/index.js";
import { historyForReport } from "./history.service.js";
import { LIMITS } from "../config/collections.options.js";

// PDF: payment history report (filter ke hisaab se) + khata wasooli ki receipt. Helpers: core/pdf.js.
// Order payments ki receipt payments module deta hai (/api/payments/:id/receipt) - yahan dohraav nahi.

const METHOD = { CASH: "Cash", UPI: "UPI", CARD: "Card", ONLINE: "Online", BANK_TRANSFER: "Bank transfer", UDHAAR: "Udhaar", OTHER: "Other" };
const STATUS = { PAID: "Paid", PENDING: "Pending", FAILED: "Failed", REFUNDED: "Refunded", REVERSED: "Reversed" };

export const historyReportPdf = async (actor, filters) => {
  const { rows, truncated, summary } = await historyForReport(actor, filters, LIMITS.reportRows);
  const shopId = isPlatform(actor) ? filters.shopId : actor.shopId;
  const shop = shopId ? await Shop.findByPk(shopId, { attributes: ["name", "city"] }) : null;
  const { doc, fonts, clean, done } = createPdf({ Title: "Payment history report" }, { bufferPages: true, layout: "landscape" });
  const width = doc.page.width - PAGE.margin * 2;
  const left = PAGE.margin;
  const bottom = doc.page.height - PAGE.margin - 30;
  const regular = (s = 8.5) => doc.font(fonts.regular).fontSize(s).fillColor("black");
  const bold = (s = 8.5) => doc.font(fonts.bold).fontSize(s).fillColor("black");

  bold(15).text("PAYMENT HISTORY REPORT", left, PAGE.margin);
  regular(9).fillColor(MUTED).text(
    clean([shop ? `${shop.name}${shop.city ? `, ${shop.city}` : ""}` : actor.role.scope === "self" ? actor.name || actor.email : "All shops", `Period: ${filters.from ? pdfDate(filters.from) : "Start"} to ${pdfDate(filters.to || new Date())}`, `Generated: ${pdfDate(new Date(), true)}`].join("  |  "))
  );
  const filterText = [filters.status && `Status ${STATUS[filters.status]}`, filters.method && `Method ${METHOD[filters.method]}`, filters.source && `Source ${filters.source}`, filters.search && `Search "${filters.search}"`].filter(Boolean).join(", ");
  if (filterText) regular(9).fillColor(MUTED).text(clean(`Filters: ${filterText}`));

  // Jod
  let y = doc.y + 8;
  const cards = [
    ["Collected", summary.collected],
    ["Udhaar (orders)", summary.udhaar],
    ["Refunded", summary.refunded],
    ["Failed", summary.failed],
    ["Pending", summary.pending],
  ];
  const cw = width / cards.length;
  cards.forEach(([label, v], i) => {
    regular(8).fillColor(MUTED).text(label, left + i * cw, y, { width: cw - 8 });
    bold(11).text(rs(v.amount), left + i * cw, y + 11, { width: cw - 8 });
    regular(7.5).fillColor(MUTED).text(`${v.count} entries`, left + i * cw, y + 26, { width: cw - 8 });
  });
  y += 46;

  const cols = [
    { k: "date", l: "Date", w: 62 },
    { k: "ref", l: "Receipt / Ref", w: 78 },
    { k: "party", l: "Customer", w: 150 },
    { k: "order", l: "Order / Khata", w: 80 },
    { k: "method", l: "Method", w: 70 },
    { k: "txn", l: "Transaction ID", w: 120 },
    { k: "status", l: "Status", w: 62 },
    { k: "amount", l: "Amount", w: width - 622, align: "right" },
  ];
  const header = () => {
    doc.rect(left, y, width, 16).fill("#EEEEEE");
    let x = left;
    for (const c of cols) {
      bold(7.5).text(c.l, x + 3, y + 4.5, { width: c.w - 6, align: c.align || "left" });
      x += c.w;
    }
    y += 16;
  };
  header();
  for (const r of rows) {
    if (y + 16 > bottom) {
      doc.addPage();
      y = PAGE.margin;
      header();
    }
    const cells = {
      date: pdfDate(r.date),
      ref: r.ref,
      party: [r.partyName, r.partyPhone].filter(Boolean).join(" "),
      order: r.order ? r.order.orderNumber : "Khata",
      method: METHOD[r.method] || r.method || "",
      txn: r.transactionId || "",
      status: STATUS[r.status] || r.status,
      amount: `${r.kind === "refund" ? "-" : ""}${num(r.amount)}`,
    };
    let x = left;
    for (const c of cols) {
      regular(7.5).text(clean(cells[c.k]), x + 3, y + 4, { width: c.w - 6, align: c.align || "left", lineBreak: false, ellipsis: true });
      x += c.w;
    }
    y += 16;
    doc.moveTo(left, y).lineTo(left + width, y).lineWidth(0.3).strokeColor("#DDDDDD").stroke();
  }
  if (!rows.length) regular(9).fillColor(MUTED).text("No payments for these filters.", left, y + 8);
  if (truncated) regular(8).fillColor(MUTED).text(`Showing first ${LIMITS.reportRows} entries. Narrow the dates for the full list.`, left, y + 8);

  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i += 1) {
    doc.switchToPage(i);
    doc.font(fonts.regular).fontSize(7.5).fillColor(MUTED).text(`Page ${i - range.start + 1} of ${range.count}`, left, doc.page.height - PAGE.margin - 14, { width, align: "right", lineBreak: false });
  }
  doc.end();
  return { buffer: await done, filename: `payment-history-${new Date().toISOString().slice(0, 10)}.pdf` };
};

/** Khata wasooli (kind payment) ki receipt: shop apni, customer apni */
export const khataReceiptPdf = async (actor, entryId) => {
  const entry = await KhataEntry.findByPk(entryId, { include: [{ model: KhataAccount, as: "account" }] });
  const allowed =
    entry &&
    entry.kind === "payment" &&
    (isPlatform(actor) || (actor.role.scope === "shop" && actor.permissions.includes("payment.view") && entry.shopId === actor.shopId) || (actor.role.scope === "self" && entry.account.customerId === actor.id));
  if (!allowed) throw new AppError("Receipt not found", 404, { code: "RECEIPT_NOT_FOUND" });
  const shop = await Shop.findByPk(entry.shopId);
  const ref = `KH-${String(entry.id).padStart(5, "0")}`;
  const { doc, fonts, clean, done } = createPdf({ Title: `Khata receipt ${ref}` });
  const left = PAGE.margin;
  const width = PAGE.width - PAGE.margin * 2;
  const regular = (s = 10) => doc.font(fonts.regular).fontSize(s).fillColor("black");
  const bold = (s = 10) => doc.font(fonts.bold).fontSize(s).fillColor("black");

  bold(16).text(clean(shop.name), left, PAGE.margin, { width: width / 2 });
  regular(9).fillColor(MUTED);
  for (const line of [shop.address, [shop.city, shop.state, shop.pincode].filter(Boolean).join(", "), shop.phone && `Phone: ${shop.phone}`].filter(Boolean)) doc.text(clean(line), { width: width / 2 });
  bold(18).text("PAYMENT RECEIPT", left + width / 2, PAGE.margin, { width: width / 2, align: "right" });
  regular(9).fillColor(MUTED).text("Khata (udhar) payment", left + width / 2, doc.y + 2, { width: width / 2, align: "right" });

  let y = Math.max(doc.y, PAGE.margin + 70) + 16;
  const rows = [
    ["Receipt No.", ref],
    ["Date", pdfDate(entry.entryDate)],
    ["Received from", entry.account.name],
    ...(entry.account.phone ? [["Mobile", entry.account.phone]] : []),
    ["Method", METHOD[entry.method] || entry.method],
    ...(entry.transactionId ? [["Transaction ID", entry.transactionId]] : []),
    ...(entry.note ? [["Note", entry.note]] : []),
  ];
  for (const [label, value] of rows) {
    regular(10).fillColor(MUTED).text(label, left, y, { width: 140 });
    bold(10).text(clean(value), left + 140, y, { width: width - 140 });
    y = doc.y + 6;
  }
  y += 10;
  doc.rect(left, y, width, 64).fill("#F1F5F1");
  regular(10).fillColor(MUTED).text("Amount received", left + 14, y + 12);
  bold(22).text(rs(entry.amount), left + 14, y + 28);
  regular(10).text(amountInWords(entry.amount), left, y + 76, { width });
  regular(8).fillColor(MUTED).text("This is a computer-generated receipt and does not need a signature.", left, PAGE.height - PAGE.margin - 20, { width, lineBreak: false });
  doc.end();
  return { buffer: await done, filename: `${ref}.pdf` };
};
