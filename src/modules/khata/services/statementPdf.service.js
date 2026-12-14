import { createPdf, PDF_PAGE as PAGE, PDF_MUTED as MUTED, pdfNum as num, pdfRs as rs, pdfDate } from "../../../core/pdf.js";
import { statementData } from "./khata.service.js";

// Customer khata statement (PDF, print layak): shop, customer, period, shuru ka balance,
// tareekh-wise Udhar (debit) / Jama (credit) / Balance, jod, aakhri balance, due / overdue.

const KIND_LABEL = { opening: "Opening", udhar: "Udhar", payment: "Payment", adjustment: "Adjustment", reversal: "Reversal" };
const balanceText = (v) => (v > 0 ? `${rs(v)} Dr` : v < 0 ? `${rs(-v)} Cr` : rs(0));

export const statementPdf = async (actor, accountId, period) => {
  const { account, shop, period: p, entries } = await statementData(actor, accountId, period);
  const { doc, fonts, clean, done } = createPdf({ Title: `Khata statement ${account.name}`, Subject: `${shop.name} khata` }, { bufferPages: true });
  const left = PAGE.margin;
  const width = PAGE.width - PAGE.margin * 2;
  const bottom = PAGE.height - PAGE.margin - 40;
  const regular = (size = 9) => doc.font(fonts.regular).fontSize(size).fillColor("black");
  const bold = (size = 9) => doc.font(fonts.bold).fontSize(size).fillColor("black");

  // Upar: shop + statement ki jaankari
  bold(16).text(clean(shop.name), left, PAGE.margin, { width: width / 2 });
  regular(8.5).fillColor(MUTED);
  for (const line of [shop.address, [shop.city, shop.state, shop.pincode].filter(Boolean).join(", "), shop.phone && `Phone: ${shop.phone}`].filter(Boolean)) doc.text(clean(line), { width: width / 2 });
  bold(16).text("KHATA STATEMENT", left + width / 2, PAGE.margin, { width: width / 2, align: "right" });
  regular(9).fillColor(MUTED).text(`Period: ${p.from ? pdfDate(p.from) : "Start"} to ${pdfDate(p.to || new Date())}`, left + width / 2, doc.y + 4, { width: width / 2, align: "right" });
  regular(9).fillColor(MUTED).text(`Generated: ${pdfDate(new Date(), true)}`, left + width / 2, doc.y + 2, { width: width / 2, align: "right" });

  let y = Math.max(doc.y, PAGE.margin + 70) + 12;
  doc.moveTo(left, y).lineTo(left + width, y).lineWidth(0.7).strokeColor("#BBBBBB").stroke();
  y += 10;
  bold(8).fillColor(MUTED).text("CUSTOMER", left, y);
  bold(11).text(clean(account.name), left, doc.y + 2, { width: width / 2 });
  regular(9);
  for (const line of [account.phone, [account.address, account.village].filter(Boolean).join(", ")].filter(Boolean)) doc.text(clean(line), { width: width / 2 });
  const b = account.balance;
  const facts = [
    ["Outstanding", rs(b.outstanding)],
    ...(b.advance > 0 ? [["Advance", rs(b.advance)]] : []),
    ["Overdue", b.overdue > 0 ? `${rs(b.overdue)} (${b.overdueDays} days)` : "None"],
    ["Next due date", b.nextDueDate ? pdfDate(b.nextDueDate) : "-"],
    ["Credit period", `${account.creditDays} days`],
  ];
  let fy = y;
  for (const [label, value] of facts) {
    regular(9).fillColor(MUTED).text(label, left + width / 2, fy, { width: 100 });
    bold(9).text(value, left + width / 2 + 100, fy, { width: width / 2 - 100, align: "right" });
    fy += 13;
  }
  y = Math.max(doc.y, fy) + 14;

  // Table
  const cols = [
    { key: "date", label: "Date", width: 62 },
    { key: "desc", label: "Description", width: 205.28 },
    { key: "due", label: "Due", width: 58 },
    { key: "debit", label: "Udhar (Dr)", width: 62, align: "right" },
    { key: "credit", label: "Jama (Cr)", width: 62, align: "right" },
    { key: "balance", label: "Balance", width: 66, align: "right" },
  ];
  const header = () => {
    doc.rect(left, y, width, 18).fill("#EEEEEE");
    let x = left;
    for (const c of cols) {
      bold(8).text(c.label, x + 3, y + 5, { width: c.width - 6, align: c.align || "left" });
      x += c.width;
    }
    y += 18;
  };
  const row = (cells, { strong = false } = {}) => {
    const descCol = cols[1];
    regular(8.5);
    const h = Math.max(20, doc.heightOfString(clean(cells.desc), { width: descCol.width - 6 }) + (cells.sub ? 12 : 0) + 8);
    if (y + h > bottom) {
      doc.addPage();
      y = PAGE.margin;
      header();
    }
    let x = left;
    for (const c of cols) {
      (strong ? bold(8.5) : regular(8.5)).text(clean(cells[c.key] ?? ""), x + 3, y + 5, { width: c.width - 6, align: c.align || "left" });
      if (c.key === "desc" && cells.sub) regular(7).fillColor(MUTED).text(clean(cells.sub), x + 3, doc.y + 1, { width: c.width - 6 });
      x += c.width;
    }
    y += h;
    doc.moveTo(left, y).lineTo(left + width, y).lineWidth(0.4).strokeColor("#DDDDDD").stroke();
  };

  header();
  row({ date: p.from ? pdfDate(p.from) : "", desc: "Opening balance", balance: balanceText(p.openingBalance) }, { strong: true });
  for (const e of entries) {
    const sub = [KIND_LABEL[e.kind], e.method, e.transactionId && `Ref ${e.transactionId}`, e.order && `Order ${e.order.orderNumber}`, e.reversed && "Reversed", e.note].filter(Boolean).join(" | ");
    row({
      date: pdfDate(e.entryDate),
      desc: e.description,
      sub,
      due: e.dueDate ? pdfDate(e.dueDate) : "",
      debit: e.type === "debit" ? num(e.amount) : "",
      credit: e.type === "credit" ? num(e.amount) : "",
      balance: balanceText(e.balance),
    });
  }
  row({ desc: "Total for period", debit: num(p.debit), credit: num(p.credit) }, { strong: true });
  row({ desc: "Closing balance", balance: balanceText(p.closingBalance) }, { strong: true });

  regular(8).fillColor(MUTED).text("Dr = amount due from customer. Cr = advance with the shop.", left, y + 8, { width });

  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i += 1) {
    doc.switchToPage(i);
    doc.font(fonts.regular).fontSize(7.5).fillColor(MUTED);
    doc.text("This is a computer-generated statement.", PAGE.margin, PAGE.height - PAGE.margin - 20, { width: width - 60, lineBreak: false });
    doc.text(`Page ${i - range.start + 1} of ${range.count}`, PAGE.margin, PAGE.height - PAGE.margin - 20, { width, align: "right", lineBreak: false });
  }
  doc.end();
  return { buffer: await done, filename: `khata-${account.id}-${(p.to || new Date().toISOString().slice(0, 10)).replace(/-/g, "")}.pdf` };
};
