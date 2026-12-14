import { createPdf, PDF_PAGE as PAGE, PDF_MUTED as MUTED, pdfNum, pdfDate } from "../../../core/pdf.js";
import { buildXlsx } from "../../../core/xlsx.js";
import { EXPORT_MAX_ROWS } from "../config/report.options.js";

// Har report `tables` deti hai ({ name, columns: [{ key, label, type }], rows, totals }) - wahi PDF / Excel banti hai.
// Hisaab report ka hi (export mein dobara nahi).

const TITLES = {
  overview: "Business overview",
  sales: "Sales report",
  shops: "Shop-wise sales",
  products: "Product-wise sales",
  categories: "Category-wise sales",
  profit: "Profit and loss",
  purchases: "Purchase report",
  expenses: "Expense report",
  stock: "Stock report",
  customers: "Customer purchases",
  udhar: "Outstanding udhar",
  payments: "Payment report",
  delivery: "Delivery performance",
  audit: "Audit log",
};

const cellText = (v, type) => {
  if (v === null || v === undefined || v === "") return type === "percent" || type === "money" ? "-" : "";
  if (type === "money") return pdfNum(v);
  if (type === "number") return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 }).format(Number(v));
  if (type === "percent") return `${Number(v).toFixed(1)}%`;
  if (type === "date") return pdfDate(v);
  return String(v);
};

const subtitle = (meta) =>
  [meta.shopName || (meta.platform ? "All shops" : ""), meta.from && meta.to ? `Period: ${pdfDate(meta.from)} to ${pdfDate(meta.to)}` : meta.asOf ? `As of ${pdfDate(meta.asOf)}` : "", meta.groupBy ? `By ${meta.groupBy}` : "", `Generated: ${pdfDate(new Date(), true)}`]
    .filter(Boolean)
    .join("  |  ");

const limitRows = (t) => ({ ...t, truncated: t.rows.length > EXPORT_MAX_ROWS, rows: t.rows.slice(0, EXPORT_MAX_ROWS) });

export const reportPdf = async (report, data) => {
  const { doc, fonts, clean, done } = createPdf({ Title: TITLES[report] }, { bufferPages: true, layout: "landscape" });
  const left = PAGE.margin;
  const width = doc.page.width - PAGE.margin * 2;
  const bottom = doc.page.height - PAGE.margin - 20;
  const font = (bold, size = 8.5) => doc.font(bold ? fonts.bold : fonts.regular).fontSize(size).fillColor("black");

  font(true, 15).text(TITLES[report].toUpperCase(), left, PAGE.margin);
  font(false, 9).fillColor(MUTED).text(clean(subtitle(data.meta)));
  let y = doc.y + 10;

  for (const raw of data.tables) {
    const t = limitRows(raw);
    const weights = t.columns.map((c) => (c.type === "text" ? 2.2 : 1));
    const unit = width / weights.reduce((a, b) => a + b, 0);
    const widths = weights.map((w) => w * unit);
    const rowH = 15;
    const header = () => {
      doc.rect(left, y, width, rowH + 2).fill("#E8F4E8");
      let x = left;
      t.columns.forEach((c, i) => {
        font(true, 8).text(clean(c.label), x + 3, y + 4, { width: widths[i] - 6, align: c.type === "text" ? "left" : "right", lineBreak: false, ellipsis: true });
        x += widths[i];
      });
      y += rowH + 4;
    };
    const line = (values, bold) => {
      if (y + rowH > bottom) {
        doc.addPage();
        y = PAGE.margin;
        header();
      }
      let x = left;
      t.columns.forEach((c, i) => {
        font(bold, 8).text(clean(cellText(values[c.key], c.type)), x + 3, y, { width: widths[i] - 6, align: c.type === "text" ? "left" : "right", lineBreak: false, ellipsis: true });
        x += widths[i];
      });
      y += rowH;
      doc.moveTo(left, y - 3).lineTo(left + width, y - 3).lineWidth(0.3).strokeColor("#BDCABE").stroke();
    };
    if (y + 60 > bottom) {
      doc.addPage();
      y = PAGE.margin;
    }
    font(true, 11).text(clean(t.name), left, y);
    y = doc.y + 4;
    header();
    if (!t.rows.length) {
      font(false, 8.5).fillColor(MUTED).text("No records", left + 3, y);
      y += rowH;
    }
    for (const row of t.rows) line(row, false);
    if (t.totals) line(t.totals, true);
    if (t.truncated) {
      font(false, 8).fillColor(MUTED).text(`Showing first ${EXPORT_MAX_ROWS} rows. Use Excel export or narrow the filters for all rows.`, left, y + 2);
      y += rowH;
    }
    y += 14;
  }

  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i += 1) {
    doc.switchToPage(range.start + i);
    font(false, 7.5).fillColor(MUTED).text(`AgriQuick  |  Page ${i + 1} of ${range.count}`, left, doc.page.height - PAGE.margin + 5, { width, align: "right", lineBreak: false });
  }
  doc.end();
  return done;
};

export const reportXlsx = (data) =>
  buildXlsx(
    data.tables.map((t) => ({
      name: t.name,
      columns: t.columns.map((c) => ({ label: c.label, type: c.type })),
      rows: t.rows.map((r) => t.columns.map((c) => r[c.key] ?? null)),
      totals: t.totals ? t.columns.map((c) => t.totals[c.key] ?? null) : null,
    }))
  );

export const exportFilename = (report, meta, ext) => `agriquick-${report}-${meta.from || meta.asOf || "report"}${meta.to ? `-to-${meta.to}` : ""}.${ext}`;
