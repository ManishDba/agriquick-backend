// Invoice ka hisaab + PDF (bina server / database ke).
import { test } from "node:test";
import assert from "node:assert/strict";
import { financialYear, invoiceNumber, supplyTypeFor, splitGst, amountInWords, todayInIndia } from "../src/modules/invoices/services/invoiceMath.js";
import { buildInvoicePdf } from "../src/modules/invoices/services/invoicePdf.service.js";

test("financial year (April-March) + invoice number (16 akshar se kam)", () => {
  assert.equal(financialYear("2026-12-10"), "2026-27");
  assert.equal(financialYear("2027-03-31"), "2026-27");
  assert.equal(financialYear("2027-04-01"), "2027-28");
  assert.equal(financialYear("2099-04-01"), "2099-00");
  assert.equal(invoiceNumber("2026-27", 12), "INV/26-27/00012");
  assert.ok(invoiceNumber("2026-27", 99999).length <= 16);
  // India ka din: UTC 31 March 20:00 = IST 1 April
  assert.equal(todayInIndia(new Date("2027-03-31T20:00:00Z")), "2027-04-01");
});

test("supply type: ek rajya -> intra, alag -> inter, pata nahi -> intra", () => {
  assert.equal(supplyTypeFor("Maharashtra", " maharashtra "), "intra");
  assert.equal(supplyTypeFor("Maharashtra", "Karnataka"), "inter");
  assert.equal(supplyTypeFor("", "Karnataka"), "intra");
  assert.equal(supplyTypeFor("Maharashtra", null), "intra");
});

test("GST bantwara: CGST + SGST ka jod hamesha poora (paise ka farak SGST mein), IGST poora", () => {
  assert.deepEqual(splitGst(28.57, "intra"), { cgst: 14.29, sgst: 14.28, igst: 0 });
  assert.deepEqual(splitGst(180, "intra"), { cgst: 90, sgst: 90, igst: 0 });
  assert.deepEqual(splitGst(0.01, "intra"), { cgst: 0.01, sgst: 0, igst: 0 });
  assert.deepEqual(splitGst(28.57, "inter"), { cgst: 0, sgst: 0, igst: 28.57 });
  for (const g of [0.03, 1.11, 99.99, 12345.67]) {
    const s = splitGst(g, "intra");
    assert.equal(Math.round((s.cgst + s.sgst) * 100), Math.round(g * 100));
  }
});

test("rakam shabdon mein (lakh / crore, paise)", () => {
  assert.equal(amountInWords(0), "Rupees Zero Only");
  assert.equal(amountInWords(1602), "Rupees One Thousand Six Hundred Two Only");
  assert.equal(amountInWords(1780.5), "Rupees One Thousand Seven Hundred Eighty and Fifty Paise Only");
  assert.equal(amountInWords(115), "Rupees One Hundred Fifteen Only");
  assert.equal(amountInWords(2_50_00_011.07), "Rupees Two Crore Fifty Lakh Eleven and Seven Paise Only");
  assert.equal(amountInWords(99_999.99), "Rupees Ninety Nine Thousand Nine Hundred Ninety Nine and Ninety Nine Paise Only");
});

const sample = (overrides = {}) => ({
  invoiceNumber: "INV/26-27/00001",
  status: "ISSUED",
  invoiceDate: "2026-12-10",
  order: { orderNumber: "AQ-00012", orderDate: "2026-12-09T10:00:00Z", paymentStatus: "PENDING" },
  fulfillment: "delivery",
  paymentMethod: "cod",
  seller: { name: "Kisan Agro Kendra", address: "Plot 14, Market Yard", city: "Pune", state: "Maharashtra", pincode: "411037", phone: "+919822011400", gstNumber: "27ABCDE1234F1Z5" },
  buyer: { name: "रमेश कुलकर्णी", phone: "+919822045190", address: "Gat 12", city: "Wagholi", state: "Maharashtra", pincode: "412207" },
  shippingAddress: { name: "Ramesh", phone: "+919822045190", address: "Gat 12", city: "Wagholi", state: "Maharashtra", pincode: "412207" },
  placeOfSupply: "Maharashtra",
  supplyType: "intra",
  items: [
    { lineNo: 1, productName: "Urea", variantName: "45 kg", sku: "UREA-45", quantity: 2, unitPrice: 300, taxInclusive: true, grossAmount: 600, discount: 0, taxableAmount: 571.43, gstRate: 5, cgstAmount: 14.29, sgstAmount: 14.28, igstAmount: 0, gstAmount: 28.57, lineTotal: 600 },
  ],
  totals: { subtotal: 600, discountTotal: 0, taxableTotal: 571.43, cgstTotal: 14.29, sgstTotal: 14.28, igstTotal: 0, gstTotal: 28.57, deliveryCharge: 40, grandTotal: 640 },
  amountInWords: amountInWords(640),
  ...overrides,
});
const pages = (buf) => Number(/\/Type \/Pages[\s\S]*?\/Count (\d+)/.exec(buf.toString("latin1"))?.[1]);

test("PDF: asli PDF, title mein invoice number, Hindi naam se toot-ta nahi", async () => {
  const buf = await buildInvoicePdf(sample());
  assert.equal(buf.subarray(0, 5).toString(), "%PDF-");
  assert.ok(buf.toString("latin1").includes("(Invoice INV/26-27/00001)"));
  assert.equal(pages(buf), 1);
  assert.ok(buf.toString("latin1").trimEnd().endsWith("%%EOF"));
});

test("PDF: IGST, cancel nishaan, 60 lines -> kai page", async () => {
  const items = Array.from({ length: 60 }, (_, i) => ({ ...sample().items[0], lineNo: i + 1, productName: `Product number ${i + 1} with a fairly long name to wrap` }));
  const buf = await buildInvoicePdf(sample({ supplyType: "inter", status: "CANCELLED", items, seller: { ...sample().seller, gstNumber: null } }));
  assert.equal(buf.subarray(0, 5).toString(), "%PDF-");
  assert.ok(pages(buf) >= 3, `pages ${pages(buf)}`);
});
