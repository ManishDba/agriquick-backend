// Reports & analytics ke niyam (ek jagah)

// "Bikri" kaunse orders: pakke hue (CONFIRMED se aage), cancel / abhi PENDING nahi. Tareekh = order ki tareekh (IST).
export const SALE_STATUSES = ["CONFIRMED", "PROCESSING", "READY", "OUT_FOR_DELIVERY", "DELIVERED"];
export const GROUP_BY = ["day", "week", "month", "year"];
export const MAX_RANGE_DAYS = 1830; // ~5 saal
export const DEFAULT_RANGE_DAYS = 30;
export const TZ = "Asia/Kolkata";

// Report ke naam (export ke liye bhi)
export const REPORTS = ["overview", "sales", "shops", "products", "categories", "profit", "purchases", "expenses", "stock", "customers", "udhar", "payments", "delivery"];
export const EXPORT_FORMATS = ["pdf", "xlsx"];
export const EXPORT_MAX_ROWS = 5000;

// Kharche (shop ke) - P&L mein
export const EXPENSE_CATEGORIES = ["RENT", "SALARY", "ELECTRICITY", "TRANSPORT", "FUEL", "MAINTENANCE", "MARKETING", "TAX_FEES", "OTHER"];
export const EXPENSE_METHODS = ["CASH", "UPI", "BANK_TRANSFER", "CARD", "CHEQUE", "OTHER"];
export const EXPENSE_LIMITS = { amount: 10_000_000, description: 200, note: 500, reference: 100 };

// Udhar ki umar (overdue din)
export const AGING_BUCKETS = [
  { key: "current", min: 0, max: 0 },
  { key: "1_30", min: 1, max: 30 },
  { key: "31_60", min: 31, max: 60 },
  { key: "61_90", min: 61, max: 90 },
  { key: "90_plus", min: 91, max: Infinity },
];
