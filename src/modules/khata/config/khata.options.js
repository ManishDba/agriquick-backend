// Khata / udhar ke options. Frontend bhi yahi rakhta hai
// (agriquick-frontend/src/modules/khata/config/khataOptions.js) - dono saath badlo.

// Entry: debit = customer par udhar badha; credit = customer ne jama kiya / udhar ghata
//   opening    -> purana baaki (debit) ya advance (credit), khata kholte waqt
//   udhar      -> maal udhaar par (order se apne aap, ya haath se)
//   payment    -> customer ne paisa diya (credit)
//   adjustment -> galti sudhaar / chhoot (debit ya credit, wajah zaroori)
//   reversal   -> galat entry ki ulti entry (entry kabhi mitayi/badli nahi jati)
export const ENTRY_KINDS = ["opening", "udhar", "payment", "adjustment", "reversal"];
export const ENTRY_TYPES = ["debit", "credit"];

// Khata mein paisa kaise aaya (order wale payments, payments module mein hote hain)
export const KHATA_PAYMENT_METHODS = ["CASH", "UPI", "CARD", "BANK_TRANSFER", "OTHER"];
// Entry par: upar wale + ONLINE (grahak ne gateway se chukaya: apne aap, haath se darj nahi)
export const ENTRY_METHODS = [...KHATA_PAYMENT_METHODS, "ONLINE"];

export const ACCOUNT_STATUSES = ["active", "inactive"];

// List filter: baaki / overdue / advance / saaf
export const BALANCE_FILTERS = ["due", "overdue", "advance", "clear"];
export const ACCOUNT_SORTS = ["balance_desc", "overdue_desc", "name_asc", "recent"];

// Udhar kitne din mein chukana (account ka apna na ho to). .env KHATA_CREDIT_DAYS (default 30)
export const defaultCreditDays = () => {
  const n = Number.parseInt(process.env.KHATA_CREDIT_DAYS, 10);
  return Number.isInteger(n) && n >= 0 && n <= 365 ? n : 30;
};

export const LIMITS = { creditDays: 365, description: 200, note: 500 };
