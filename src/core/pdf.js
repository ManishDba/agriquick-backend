// PDF (invoice, payment receipt...) ke common helpers - library: pdfkit.
// Font: default Helvetica (sirf Latin). Hindi ke liye Unicode TTF:
//   .env  INVOICE_PDF_FONT=C:/Windows/Fonts/Nirmala.ttf   INVOICE_PDF_FONT_BOLD=C:/Windows/Fonts/NirmalaB.ttf
// Na ho to jo akshar Helvetica mein nahi, wo "?" ban jate hain (PDF kabhi toot-ta nahi).
import fs from "node:fs";
import PDFDocument from "pdfkit";

export const PDF_PAGE = { margin: 40, width: 595.28, height: 841.89 };
export const PDF_MUTED = "#555555";

/** 1234.5 -> "1,234.50" (Indian grouping) */
export const pdfNum = (v) => new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(v || 0));
export const pdfRs = (v) => `Rs. ${pdfNum(v)}`;
/** Tareekh India ke samay se: "10 Dec 2026" (withTime: "10 Dec 2026, 09:42 am") */
export const pdfDate = (v, withTime = false) =>
  new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
    timeZone: "Asia/Kolkata",
  }).format(new Date(v));

const loadFonts = () => {
  const regular = process.env.INVOICE_PDF_FONT;
  const bold = process.env.INVOICE_PDF_FONT_BOLD || regular;
  if (regular && fs.existsSync(regular) && fs.existsSync(bold)) return { regular, bold, unicode: true };
  return { regular: "Helvetica", bold: "Helvetica-Bold", unicode: false };
};

/**
 * Naya A4 PDF.  const { doc, fonts, clean, done } = createPdf({ Title: "..." });  ...  doc.end(); return done;
 *   clean(text): font mein na ho wo akshar "?"   done: Promise<Buffer>
 */
export const createPdf = (info, options = {}) => {
  const fonts = loadFonts();
  const doc = new PDFDocument({ size: "A4", margin: PDF_PAGE.margin, info: { Creator: "AgriQuick", ...info }, ...options });
  const chunks = [];
  const done = new Promise((resolve, reject) => {
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  const clean = (v) => {
    const text = v === null || v === undefined ? "" : String(v);
    return fonts.unicode ? text : text.replace(/[^\x20-\x7E\xA0-\xFF\n]/g, "?");
  };
  return { doc, fonts, clean, done };
};
