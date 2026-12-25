import { createPdf, PDF_PAGE as PAGE, PDF_MUTED as MUTED, pdfNum as num, pdfRs as rs, pdfDate } from "../../../core/pdf.js";

// Invoice ka PDF (A4, print layak). Serialize kiya hua invoice -> Buffer.
// Font / common helpers: core/pdf.js (Hindi ke liye INVOICE_PDF_FONT).

const CONTENT = PAGE.width - PAGE.margin * 2;
const BOTTOM = PAGE.height - PAGE.margin - 40; // footer ki jagah
const LINE = "#BBBBBB";

const date = (v) => pdfDate(v);

const PAYMENT_LABEL = { cod: { pickup: "Cash on pickup", delivery: "Cash on delivery" }, online: { pickup: "Online payment", delivery: "Online payment" } };
const PAYMENT_STATUS_LABEL = { PENDING: "Pending", PARTIALLY_PAID: "Partly paid", PAID: "Paid", FAILED: "Failed", REFUNDED: "Refunded" };

/** Columns: intra -> CGST + SGST; inter -> IGST. width ka jod = CONTENT */
const columnsFor = (supplyType) =>
  supplyType === "inter"
    ? [
        { key: "no", label: "#", width: 18 },
        { key: "item", label: "Item", width: 177.28 },
        { key: "qty", label: "Qty", width: 30, align: "right" },
        { key: "rate", label: "Rate", width: 55, align: "right" },
        { key: "disc", label: "Disc.", width: 45, align: "right" },
        { key: "taxable", label: "Taxable", width: 65, align: "right" },
        { key: "igst", label: "IGST", width: 60, align: "right" },
        { key: "total", label: "Total", width: 64.72, align: "right" },
      ]
    : [
        { key: "no", label: "#", width: 18 },
        { key: "item", label: "Item", width: 147.28 },
        { key: "qty", label: "Qty", width: 30, align: "right" },
        { key: "rate", label: "Rate", width: 55, align: "right" },
        { key: "disc", label: "Disc.", width: 45, align: "right" },
        { key: "taxable", label: "Taxable", width: 60, align: "right" },
        { key: "cgst", label: "CGST", width: 50, align: "right" },
        { key: "sgst", label: "SGST", width: 50, align: "right" },
        { key: "total", label: "Total", width: 59.72, align: "right" },
      ];

const addressLines = (a) =>
  a
    ? [a.address, a.landmark, [a.city, a.state, a.pincode].filter(Boolean).join(", ")].filter(Boolean)
    : [];

/** Ek bill doc ke chalu page se banao. Ant mein iske pages likh diye jate hain (memory khaali; "Page 1 of N" har bill ka apna) */
const drawInvoice = ({ doc, fonts, clean }, invoice) => {
    const title = invoice.seller.gstNumber ? "TAX INVOICE" : "INVOICE";

    const regular = (size = 9) => doc.font(fonts.regular).fontSize(size).fillColor("black");
    const bold = (size = 9) => doc.font(fonts.bold).fontSize(size).fillColor("black");
    const hr = (y, color = LINE) => doc.moveTo(PAGE.margin, y).lineTo(PAGE.width - PAGE.margin, y).lineWidth(0.7).strokeColor(color).stroke();

    // ---------- upar: shop + invoice ki jaankari ----------
    const left = PAGE.margin;
    const rightX = PAGE.margin + CONTENT / 2 + 20;
    const rightW = CONTENT / 2 - 20;
    let y = PAGE.margin;

    bold(16).text(clean(invoice.seller.name), left, y, { width: CONTENT / 2 });
    let ly = doc.y + 2;
    regular(8.5).fillColor(MUTED);
    for (const line of addressLines(invoice.seller)) {
      doc.text(clean(line), left, ly, { width: CONTENT / 2 });
      ly = doc.y;
    }
    const contact = [invoice.seller.phone && `Phone: ${invoice.seller.phone}`, invoice.seller.email].filter(Boolean).join("  |  ");
    if (contact) {
      doc.text(clean(contact), left, ly, { width: CONTENT / 2 });
      ly = doc.y;
    }
    bold(9).text(`GSTIN: ${clean(invoice.seller.gstNumber || "Not registered")}`, left, ly + 2, { width: CONTENT / 2 });
    ly = doc.y;

    bold(18).text(title, rightX, y, { width: rightW, align: "right" });
    let ry = doc.y + 4;
    const meta = [
      ["Invoice No.", invoice.invoiceNumber],
      ["Invoice Date", date(invoice.invoiceDate)],
      ["Order No.", invoice.order.orderNumber],
      ["Order Date", date(invoice.order.orderDate)],
      ["Place of Supply", invoice.placeOfSupply || "-"],
      ["Supply", invoice.supplyType === "inter" ? "Inter-state (IGST)" : "Intra-state (CGST + SGST)"],
    ];
    for (const [label, value] of meta) {
      regular(8.5).fillColor(MUTED).text(label, rightX, ry, { width: 90 });
      bold(8.5).text(clean(value), rightX + 90, ry, { width: rightW - 90, align: "right" });
      ry = Math.max(doc.y, ry + 11);
    }
    y = Math.max(ly, ry) + 10;
    hr(y);
    y += 10;

    // ---------- Bill to / Ship to ----------
    const block = (heading, lines, x) => {
      bold(8).fillColor(MUTED).text(heading, x, y, { width: CONTENT / 2 - 10 });
      let by = doc.y + 2;
      lines.forEach((line, i) => {
        (i === 0 ? bold(9.5) : regular(8.5)).text(clean(line), x, by, { width: CONTENT / 2 - 10 });
        by = doc.y;
      });
      return by;
    };
    const buyer = invoice.buyer;
    const billEnd = block("BILL TO", [buyer.name, ...addressLines(buyer), [buyer.phone && `Phone: ${buyer.phone}`, buyer.email].filter(Boolean).join("  |  ")].filter(Boolean), left);
    const ship = invoice.shippingAddress;
    const shipEnd = ship
      ? block("SHIP TO", [ship.name, ...addressLines(ship), ship.phone && `Phone: ${ship.phone}`].filter(Boolean), rightX)
      : block("DELIVERY", [invoice.order.channel === "pos" ? "Sold at shop counter" : "Pickup at shop counter", invoice.seller.name], rightX);
    y = Math.max(billEnd, shipEnd) + 12;

    // ---------- items table ----------
    const cols = columnsFor(invoice.supplyType);
    const drawHeader = () => {
      doc.rect(left, y, CONTENT, 18).fill("#EEEEEE");
      let x = left;
      for (const c of cols) {
        bold(8).text(c.label, x + 3, y + 5, { width: c.width - 6, align: c.align || "left" });
        x += c.width;
      }
      y += 18;
    };
    drawHeader();

    const cell = (c, item) => {
      switch (c.key) {
        case "no":
          return [String(item.lineNo)];
        case "qty":
          return [String(item.quantity)];
        case "rate":
          return [num(item.unitPrice), item.taxInclusive ? "incl. GST" : null];
        case "disc":
          return [item.discount > 0 ? num(item.discount) : "-"];
        case "taxable":
          return [num(item.taxableAmount)];
        case "cgst":
          return [num(item.cgstAmount), `@${item.gstRate / 2}%`];
        case "sgst":
          return [num(item.sgstAmount), `@${item.gstRate / 2}%`];
        case "igst":
          return [num(item.igstAmount), `@${item.gstRate}%`];
        case "total":
          return [num(item.lineTotal)];
        default:
          return [item.productName, packText(item), batchText(item)];
      }
    };

    const packText = (item) => [item.variantName, item.sku && `SKU ${item.sku}`].filter(Boolean).join(" | ");

    // Batch + expiry (khaad / dawai ke bill par zaroori): "Batch B12, Exp 31 Mar 2027"
    const batchText = (item) =>
      (item.batches || []).map((b) => [`Batch ${b.batchNumber}`, b.expiryDate && `Exp ${date(b.expiryDate)}`, item.batches.length > 1 && `x${b.quantity}`].filter(Boolean).join(", ")).join("; ");

    for (const item of invoice.items) {
      const itemCol = cols.find((c) => c.key === "item");
      bold(8.5);
      const nameH = doc.heightOfString(clean(item.productName), { width: itemCol.width - 6 });
      regular(7);
      // Lamba SKU / batch kai line le sakta hai: asli unchai naapo, warna neeche ki lakeer upar chadhti hai
      const smallH = (text) => (text ? doc.heightOfString(clean(text), { width: itemCol.width - 6 }) + 1 : 0);
      const rowH = Math.max(24, 5 + nameH + smallH(packText(item)) + smallH(batchText(item)) + 4);
      if (y + rowH > BOTTOM) {
        doc.addPage();
        y = PAGE.margin;
        drawHeader();
      }
      let x = left;
      for (const c of cols) {
        const [main, sub, extra] = cell(c, item);
        (c.key === "item" ? bold(8.5) : regular(8.5)).text(clean(main), x + 3, y + 5, { width: c.width - 6, align: c.align || "left" });
        if (sub) regular(7).fillColor(MUTED).text(clean(sub), x + 3, doc.y + 1, { width: c.width - 6, align: c.align || "left" });
        if (extra) regular(7).fillColor(MUTED).text(clean(extra), x + 3, doc.y + 1, { width: c.width - 6 });
        x += c.width;
      }
      y += rowH;
      hr(y, "#DDDDDD");
    }

    // ---------- totals ----------
    const t = invoice.totals;
    const rows = [
      ["Subtotal", rs(t.subtotal)],
      ...(t.discountTotal > 0 ? [["Discount", `- ${rs(t.discountTotal)}`]] : []),
      ["Taxable value", rs(t.taxableTotal)],
      ...(invoice.supplyType === "inter" ? [["IGST", rs(t.igstTotal)]] : [["CGST", rs(t.cgstTotal)], ["SGST", rs(t.sgstTotal)]]),
      ...(invoice.order.channel === "pos" ? [] : [[invoice.fulfillment === "delivery" ? "Delivery charge" : "Shop pickup", t.deliveryCharge > 0 ? rs(t.deliveryCharge) : "Free"]]),
    ];
    const boxW = 220;
    const boxX = PAGE.width - PAGE.margin - boxW;
    if (y + rows.length * 14 + 80 > BOTTOM) {
      doc.addPage();
      y = PAGE.margin;
    }
    y += 10;
    const totalsTop = y;
    for (const [label, value] of rows) {
      regular(9).fillColor(MUTED).text(label, boxX, y, { width: 110 });
      regular(9).text(value, boxX + 110, y, { width: boxW - 110, align: "right" });
      y += 14;
    }
    doc.moveTo(boxX, y).lineTo(boxX + boxW, y).lineWidth(0.7).strokeColor("black").stroke();
    y += 5;
    bold(11).text("Grand Total", boxX, y, { width: 110 });
    bold(11).text(rs(t.grandTotal), boxX + 110, y, { width: boxW - 110, align: "right" });
    y += 18;

    // Baayen: rakam shabdon mein + payment
    const wordsW = CONTENT - boxW - 20;
    bold(8).fillColor(MUTED).text("AMOUNT IN WORDS", left, totalsTop, { width: wordsW });
    regular(9).text(invoice.amountInWords, left, doc.y + 2, { width: wordsW });
    bold(8).fillColor(MUTED).text("PAYMENT", left, doc.y + 8, { width: wordsW });
    const method = invoice.order.channel === "pos" ? "Counter sale" : PAYMENT_LABEL[invoice.paymentMethod]?.[invoice.fulfillment] || invoice.paymentMethod;
    regular(9).text(`${method}  |  Status: ${PAYMENT_STATUS_LABEL[invoice.order.paymentStatus] || invoice.order.paymentStatus || "-"}`, left, doc.y + 2, { width: wordsW });
    if (invoice.items.some((i) => i.taxInclusive)) {
      regular(7.5).fillColor(MUTED).text("Rates marked \"incl. GST\" already include GST; the taxable value is shown after removing it.", left, doc.y + 6, { width: wordsW });
    }

    // ---------- har page: cancel nishaan + footer ----------
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i += 1) {
      doc.switchToPage(i);
      if (invoice.status === "CANCELLED") {
        doc.save();
        doc.rotate(-30, { origin: [PAGE.width / 2, PAGE.height / 2] });
        doc.font(fonts.bold).fontSize(80).fillColor("#D32F2F").fillOpacity(0.15).text("CANCELLED", 0, PAGE.height / 2 - 40, { width: PAGE.width, align: "center", lineBreak: false });
        doc.restore();
        doc.fillOpacity(1);
      }
      const fy = PAGE.height - PAGE.margin - 20;
      doc.font(fonts.regular).fontSize(7.5).fillColor(MUTED);
      doc.text("This is a computer-generated invoice and does not need a signature.", PAGE.margin, fy, { width: CONTENT - 60, lineBreak: false });
      doc.text(`Page ${i - range.start + 1} of ${range.count}`, PAGE.margin, fy, { width: CONTENT, align: "right", lineBreak: false });
    }

    doc.flushPages();
};

/** Ek bill. invoice = serialize() ka roop. Lautata hai Promise<Buffer>. */
export const buildInvoicePdf = (invoice) => {
  const pdf = createPdf(
    { Title: `Invoice ${invoice.invoiceNumber}`, Author: invoice.seller.name, Subject: `Order ${invoice.order.orderNumber}` },
    { bufferPages: true }
  );
  drawInvoice(pdf, invoice);
  pdf.doc.end();
  return pdf.done;
};

/** Kai bill ek PDF mein, har bill naye page se. Beech-beech mein server ko doosre kaam ke liye chhodta hai */
export const buildInvoicesPdf = async (invoices) => {
  const pdf = createPdf({ Title: `Invoices (${invoices.length})`, Author: "AgriQuick" }, { bufferPages: true });
  for (const [i, invoice] of invoices.entries()) {
    if (i) pdf.doc.addPage();
    drawInvoice(pdf, invoice);
    if (i % 5 === 4) await new Promise((resolve) => setImmediate(resolve));
  }
  pdf.doc.end();
  return pdf.done;
};
