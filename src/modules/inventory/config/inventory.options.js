// Stock badlaav ke prakaar aur unki wajah (reason). Frontend bhi yahi list rakhta hai
// (agriquick-frontend/src/modules/inventory/config/inventoryOptions.js) - dono saath badlo.
//   add    -> stock badhta hai
//   remove -> stock ghatta hai
//   set    -> gina hua asli number (stock count); farak movement mein darj
export const MOVEMENT_REASONS = {
  add: ["purchase", "opening", "customer_return", "transfer_in", "correction", "other"],
  remove: ["sale", "damaged", "expired", "supplier_return", "transfer_out", "correction", "other"],
  set: ["stock_count", "correction"],
};

// Sirf system (haath se nahi chuna jaata): delivery fail -> maal dukaan lauta (delivery module)
//   sale_cancelled: counter (POS) bill radd -> maal wapas usi batch mein;  batch_assigned: purane stock ko batch diya (kul wahi)
export const SYSTEM_REASONS = ["delivery_failed", "sale_cancelled", "batch_assigned"];

// Expiry ki chetavani itne din pehle (bade se chhota). Frontend bhi yahi rakhta hai.
export const EXPIRY_ALERT_DAYS = [30, 15, 7];
export const BATCH_STATUSES = ["expired", "d7", "d15", "d30", "ok", "no_expiry"];

export const MOVEMENT_TYPES = Object.keys(MOVEMENT_REASONS);
export const ALL_REASONS = [...new Set([...Object.values(MOVEMENT_REASONS).flat(), ...SYSTEM_REASONS])];

// List filter: stock ki haalat
export const STOCK_STATUSES = ["in_stock", "low", "out"];

export const MAX_QUANTITY = 10_000_000; // ek movement / stock ki upar ki seema
