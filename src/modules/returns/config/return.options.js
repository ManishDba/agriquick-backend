// Maal wapsi ke options. Frontend bhi yahi rakhta hai
// (agriquick-frontend/src/modules/returns/config/returnOptions.js) - dono saath badlo.

export const SALES_REASONS = ["not_needed", "wrong_item", "damaged", "expired", "quality_issue", "other"];
export const PURCHASE_REASONS = ["damaged", "expired", "wrong_item", "quality_issue", "excess", "other"];

// Grahak se wapas aaye maal ki haalat. Sirf "sellable" stock mein jata hai (aur wo bhi expired na ho)
export const CONDITIONS = ["sellable", "opened", "damaged", "expired"];

// Stock mein kyun gaya / nahi gaya
export const STOCK_RESULTS = ["RESTOCKED", "NOT_SELLABLE", "EXPIRED", "PRODUCT_REMOVED"];

// Order ke payment se zyada bacha paisa: naqad / online wapas, ya khate mein jama
export const SETTLEMENTS = ["refund", "khata"];
export const REFUND_METHODS = ["CASH", "UPI", "CARD", "BANK_TRANSFER", "ONLINE"];

// NONE: paisa dena hi nahi (order ka baaki ghata). Baaki payments ke refund records se
export const REFUND_STATUSES = ["NONE", "PENDING", "SUCCESS", "FAILED"];

export const LIMITS = { note: 500, items: 100 };
