// Payment ke options. Frontend bhi yahi rakhta hai
// (agriquick-frontend/src/modules/payments/config/paymentOptions.js) - dono saath badlo.

// Paisa kaise aaya. ONLINE sirf gateway se (shop haath se ONLINE darj nahi karti).
// UDHAAR: maal udhaar par diya (order ka hisaab poora, paisa customer par baaki - khata module aage).
export const PAYMENT_METHODS = ["CASH", "UPI", "CARD", "ONLINE", "BANK_TRANSFER", "UDHAAR"];
export const MANUAL_METHODS = ["CASH", "UPI", "CARD", "BANK_TRANSFER", "UDHAAR"];
// In tareekon mein transaction / reference ID zaroori (UPI ref, card slip, bank UTR)
export const REFERENCE_REQUIRED = ["UPI", "CARD", "BANK_TRANSFER"];

// Har record: payment (paisa aaya) ya refund (paisa wapas)
export const RECORD_TYPES = ["payment", "refund"];
// Record ki haalat: PENDING (gateway par chal raha) -> SUCCESS / FAILED
export const RECORD_STATUSES = ["PENDING", "SUCCESS", "FAILED"];

export const LIMITS = { note: 500, reference: 100, reason: 500 };
