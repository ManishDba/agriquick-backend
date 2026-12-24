// Wapsi ki rasid (A4 PDF, print layak): grahak ki wapsi (sales) aur supplier ko wapsi (purchase). Helpers: core/pdf.js
import { createPdf, PDF_PAGE as PAGE, PDF_MUTED as MUTED, pdfNum as num, pdfRs as rs, pdfDate } from "../../../core/pdf.js";
import { amountInWords } from "../../invoices/services/invoiceMath.js";
import { salesReceiptData } from "./salesReturn.service.js";
import { purchaseReceiptData } from "./purchaseReturn.service.js";

const REASON = { not_needed: "Not needed", wrong_item: "Wrong item", damaged: "Damaged", expired: "Expired", quality_issue: "Quality issue", excess: "Excess stock", other: "Other" };
const CONDITION = { sellable: "Good", opened: "Opened", damaged: "Damaged", expired: "Expired" };
const METHOD = { CASH: "Cash", UPI: "UPI", CARD: "Card", ONLINE: "Online (gateway)", BANK_TRANSFER: "Bank transfer", UDHAAR: "Credited to khata" };
const STATUS = { PENDING: "PENDING - not paid yet", SUCCESS: "Done", FAILED: "FAILED - not paid" };

const COLUMNS = [
  { key: "no", label: "#", width: 20 },
  { key: "item", label: "Item", width: 215.28 },
  { key: "reason", label: "Reason", width: 90 },
  { key: "qty", label: "Qty", width: 35, align: "right" },
  { key: "taxable", label: "Taxable", width: 55, align: "right" },
  { key: "gst", label: "GST", width: 45, align: "right" },
  { key: "total", label: "Total", width: 55, align: "right" },
];

const build = ({ record, shop, title, meta, party, summary, notes }) => {
  const { doc, fonts, clean, done } = createPdf({ Title: `${title} ${record.number}`, Author: shop.name });
  const left = PAGE.margin;
  const width = PAGE.width - PAGE.margin * 2;
  const bottom = PAGE.height - PAGE.margin - 40;
  const regular = (size = 9) => doc.font(fonts.regular).fontSize(size).fillColor("black");
  const bold = (size = 9) => doc.font(fonts.bold).fontSize(size).fillColor("black");
  const line = (y) => doc.moveTo(left, y).lineTo(left + width, y).lineWidth(0.7).strokeColor("#CCCCCC").stroke();
  const ensure = (y, height) => {
    if (y + height <= bottom) return y;
    doc.addPage();
    return PAGE.margin;
  };

  // ---------- shop + rasid ki jaankari ----------
  bold(15).text(clean(shop.name), left, PAGE.margin, { width: width / 2 });
  regular(8.5).fillColor(MUTED);
  for (const text of [shop.address, [shop.city, shop.state, shop.pincode].filter(Boolean).join(", "), shop.phone && `Phone: ${shop.phone}`].filter(Boolean)) doc.text(clean(text), { width: width / 2 });
  if (shop.gstNumber) bold(9).text(`GSTIN: ${clean(shop.gstNumber)}`, { width: width / 2 });
  const leftEnd = doc.y;
  const rx = left + width / 2 + 10;
  const rw = width / 2 - 10;
  bold(15).text(title, rx, PAGE.margin, { width: rw, align: "right" });
  let y = doc.y + 6;
  for (const [label, value] of [["Return No.", record.number], ["Return date", pdfDate(record.returnDate)], ...meta]) {
    regular(8.5).fillColor(MUTED).text(label, rx, y, { width: 90 });
    bold(8.5).text(clean(value), rx + 90, y, { width: rw - 90, align: "right" });
    y = Math.max(doc.y, y + 12);
  }
  y = Math.max(y, leftEnd) + 10;
  line(y);
  y += 10;
  bold(8).fillColor(MUTED).text(party.label, left, y);
  bold(10).text(clean(party.lines[0]), left, doc.y + 2, { width });
  for (const text of party.lines.slice(1).filter(Boolean)) regular(8.5).text(clean(text), left, doc.y, { width });
  y = doc.y + 12;

  // ---------- maal ----------
  const header = () => {
    doc.rect(left, y, width, 18).fill("#EEEEEE");
    let x = left;
    for (const c of COLUMNS) {
      bold(8).text(c.label, x + 3, y + 5, { width: c.width - 6, align: c.align || "left" });
      x += c.width;
    }
    y += 18;
  };
  header();
  record.items.forEach((item, i) => {
    const sub = [item.variantName, item.batchNumber && `Batch ${item.batchNumber}`, item.expiryDate && `Exp ${pdfDate(item.expiryDate)}`].filter(Boolean).join(" | ");
    const cells = {
      no: [String(i + 1)],
      item: [item.productName, sub],
      reason: [REASON[item.reason], item.condition && `Condition: ${CONDITION[item.condition]}`],
      qty: [String(item.quantity)],
      taxable: [num(item.taxableAmount)],
      gst: [num(item.gstAmount), `@${item.gstRate}%`],
      total: [num(item.totalAmount)],
    };
    bold(8.5);
    const nameH = doc.heightOfString(clean(item.productName), { width: COLUMNS[1].width - 6 });
    regular(7);
    const rowH = Math.max(26, nameH + doc.heightOfString(clean(sub), { width: COLUMNS[1].width - 6 }) + 11);
    if (y + rowH > bottom) {
      doc.addPage();
      y = PAGE.margin;
      header();
    }
    let x = left;
    for (const c of COLUMNS) {
      const [main, extra] = cells[c.key];
      (c.key === "item" ? bold(8.5) : regular(8.5)).text(clean(main), x + 3, y + 5, { width: c.width - 6, align: c.align || "left" });
      if (extra) regular(7).fillColor(MUTED).text(clean(extra), x + 3, doc.y + 1, { width: c.width - 6, align: c.align || "left" });
      x += c.width;
    }
    y += rowH;
    line(y);
  });

  // ---------- jod ----------
  y = ensure(y + 12, summary.length * 15 + 60);
  const boxX = left + width - 250;
  for (const [label, value, strong] of summary) {
    (strong ? bold(10) : regular(9)).text(clean(label), boxX, y, { width: 150 });
    (strong ? bold(10) : regular(9)).text(clean(value), boxX + 150, y, { width: 100, align: "right" });
    y += strong ? 18 : 15;
  }
  regular(8.5).text(amountInWords(record.totalAmount), left, y + 4, { width });
  y = doc.y + 12;

  for (const { heading, lines } of notes) {
    y = ensure(y, 20 + lines.length * 13);
    bold(9).text(heading, left, y, { width });
    for (const text of lines) regular(8.5).text(clean(text), left, doc.y + 2, { width });
    y = doc.y + 10;
  }
  y = ensure(y + 34, 20);
  regular(8.5).fillColor(MUTED).text(party.sign, left, y, { width: width / 2 });
  regular(8.5).fillColor(MUTED).text(`For ${clean(shop.name)}`, left + width / 2, y, { width: width / 2, align: "right" });
  doc.end();
  return done;
};

const address = (a) => [a?.address, a?.city, a?.state, a?.pincode].filter(Boolean).join(", ");

export const salesReceiptPdf = async (actor, id) => {
  const { record, shop } = await salesReceiptData(actor, id);
  const tax = record.invoice.supplyType === "inter" ? [["IGST", rs(record.tax.igst)]] : [["CGST", rs(record.tax.cgst)], ["SGST", rs(record.tax.sgst)]];
  const buffer = await build({
    record,
    shop,
    title: "SALES RETURN",
    meta: [["Invoice No.", record.invoice.number], ["Invoice date", pdfDate(record.invoice.date)], ["Order No.", record.order.number]],
    party: { label: "RETURNED BY", lines: [record.customer.name, record.customer.phone && `Phone: ${record.customer.phone}`], sign: "Customer signature" },
    summary: [["Taxable value", rs(record.taxableTotal)], ...tax, ["Total returned", rs(record.totalAmount), true], ...(record.dueAdjusted > 0 ? [["Reduced from amount due", rs(record.dueAdjusted)]] : []), ...(record.refundAmount > 0 ? [["To customer (refund / khata)", rs(record.refundAmount)]] : [])],
    notes: [
      ...(record.refunds.length ? [{ heading: "Refund", lines: record.refunds.map((p) => `${p.number}  |  ${METHOD[p.method]}  |  ${rs(p.amount)}  |  ${STATUS[p.status]}${p.transactionId ? `  |  Ref ${p.transactionId}` : ""}`) }] : []),
      ...(record.note ? [{ heading: "Note", lines: [record.note] }] : []),
    ],
  });
  return { buffer, filename: `${record.number}.pdf` };
};

export const purchaseReceiptPdf = async (actor, id) => {
  const { record, shop, supplier } = await purchaseReceiptData(actor, id);
  const buffer = await build({
    record,
    shop,
    title: "PURCHASE RETURN",
    meta: [["Purchase No.", record.purchase.number], ["Purchase date", pdfDate(record.purchase.date)], ...(record.purchase.billNo ? [["Supplier bill", record.purchase.billNo]] : [])],
    party: { label: "RETURNED TO", lines: [supplier.name, address(supplier), supplier.phone && `Phone: ${supplier.phone}`, supplier.gstNumber && `GSTIN: ${supplier.gstNumber}`], sign: "Received by (supplier)" },
    summary: [["Taxable value", rs(record.taxableTotal)], ["GST", rs(record.gstTotal)], ["Total returned", rs(record.totalAmount), true]],
    notes: [{ heading: "Settlement", lines: ["Amount reduced from the balance payable to the supplier."] }, ...(record.note ? [{ heading: "Note", lines: [record.note] }] : [])],
  });
  return { buffer, filename: `${record.number}.pdf` };
};
