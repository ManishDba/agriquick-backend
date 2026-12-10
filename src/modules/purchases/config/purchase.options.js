// Purchase ke options. Frontend bhi yahi list rakhta hai
// (agriquick-frontend/src/modules/purchases/config/purchaseOptions.js) - dono saath badlo.

export const PO_STATUSES = ["DRAFT", "ORDERED", "PARTIALLY_RECEIVED", "RECEIVED", "CANCELLED"];
export const PAYMENT_STATUSES = ["UNPAID", "PARTIALLY_PAID", "PAID"];
export const PAYMENT_METHODS = ["cash", "upi", "bank", "cheque", "other"];

// Kis status mein kya ho sakta hai
export const CAN = {
  editItems: ["DRAFT"], // supplier/items/daam badalna
  order: ["DRAFT"],
  receive: ["ORDERED", "PARTIALLY_RECEIVED"],
  cancel: ["DRAFT", "ORDERED"], // kuch aa gaya ho to nahi
  pay: ["ORDERED", "PARTIALLY_RECEIVED", "RECEIVED"],
  editDetails: ["DRAFT", "ORDERED", "PARTIALLY_RECEIVED", "RECEIVED"], // bill no., tareekh, note
};

export const LIMITS = { items: 100 };
