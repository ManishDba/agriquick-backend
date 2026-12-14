// Invoice ka hisaab: chhote, pure functions (tests seedhe jaanchte hain).
import { INVOICE_TIMEZONE } from "../config/invoice.options.js";

export const money = (v) => Math.round(Number(v || 0) * 100) / 100;

/** Aaj ki tareekh India ke samay se: "2026-12-10" */
export const todayInIndia = (now = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: INVOICE_TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);

/** Financial year (April-March): "2026-12-10" -> "2026-27", "2027-03-31" -> "2026-27", "2027-04-01" -> "2027-28" */
export const financialYear = (isoDate) => {
  const [y, m] = isoDate.split("-").map(Number);
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
};

/** Invoice number: shop + financial year ka kram. ("2026-27", 12) -> "INV/26-27/00012" (16 akshar se kam: GST niyam) */
export const invoiceNumber = (fy, seq) => `INV/${fy.slice(2)}/${String(seq).padStart(5, "0")}`;

/** Rajya ka naam tulna layak: "Maharashtra " / "MAHARASHTRA" -> "maharashtra" */
const stateKey = (s) => String(s || "").toLowerCase().replace(/[^a-z]/g, "");

/**
 * Supply ka prakaar: shop ka rajya == place of supply -> intra (CGST + SGST), warna inter (IGST).
 * Koi rajya pata na ho to intra (shop ke rajya ki bikri maani jati hai).
 */
export const supplyTypeFor = (shopState, placeOfSupply) =>
  !stateKey(shopState) || !stateKey(placeOfSupply) || stateKey(shopState) === stateKey(placeOfSupply) ? "intra" : "inter";

/** GST ko baanto: intra -> CGST + SGST (aadha-aadha; paisa ka farak SGST mein, jod hamesha poora); inter -> IGST */
export const splitGst = (gst, supplyType) => {
  // Paise (poore number) mein: 28.57 / 2 jaise float ke round-off se bachav
  const paise = Math.round(Number(gst || 0) * 100);
  if (supplyType === "inter") return { cgst: 0, sgst: 0, igst: paise / 100 };
  const cgst = Math.round(paise / 2);
  return { cgst: cgst / 100, sgst: (paise - cgst) / 100, igst: 0 };
};

// ---------- rakam shabdon mein (Indian: lakh, crore) ----------
const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

const belowHundred = (n) => (n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ""}`);
const belowThousand = (n) => {
  const h = Math.floor(n / 100);
  const rest = n % 100;
  return [h ? `${ONES[h]} Hundred` : "", rest ? belowHundred(rest) : ""].filter(Boolean).join(" ");
};

const wholeWords = (n) => {
  if (n === 0) return "Zero";
  const parts = [];
  const crore = Math.floor(n / 10_000_000);
  const lakh = Math.floor((n % 10_000_000) / 100_000);
  const thousand = Math.floor((n % 100_000) / 1000);
  const rest = n % 1000;
  if (crore) parts.push(`${wholeWords(crore)} Crore`);
  if (lakh) parts.push(`${belowHundred(lakh)} Lakh`);
  if (thousand) parts.push(`${belowHundred(thousand)} Thousand`);
  if (rest) parts.push(belowThousand(rest));
  return parts.join(" ");
};

/** 1780.5 -> "Rupees One Thousand Seven Hundred Eighty and Fifty Paise Only" */
export const amountInWords = (amount) => {
  const paiseTotal = Math.round(Math.abs(Number(amount || 0)) * 100);
  const rupees = Math.floor(paiseTotal / 100);
  const paise = paiseTotal % 100;
  return `Rupees ${wholeWords(rupees)}${paise ? ` and ${belowHundred(paise)} Paise` : ""} Only`;
};
