// Invoice ke options. Frontend bhi yahi rakhta hai
// (agriquick-frontend/src/modules/invoices/config/invoiceOptions.js) - dono saath badlo.

// ISSUED = chalu bill; CANCELLED = order cancel hua (bill void, number wahi rehta hai, mitaya nahi jata)
export const INVOICE_STATUSES = ["ISSUED", "CANCELLED"];

// intra = shop aur place of supply ek rajya (CGST + SGST); inter = alag rajya (IGST)
export const SUPPLY_TYPES = ["intra", "inter"];

// In order status par invoice ban sakta hai (CONFIRMED par apne aap banta hai)
export const INVOICE_ORDER_STATUSES = ["CONFIRMED", "PROCESSING", "READY", "OUT_FOR_DELIVERY", "DELIVERED"];

// Bill ka samay: India (financial year April-March isi se)
export const INVOICE_TIMEZONE = "Asia/Kolkata";

// "Sab PDF": filter ke saare bill ek file mein, ek baar mein itne tak (server par bojh / file ka size)
export const BULK_PDF_MAX = 300;
