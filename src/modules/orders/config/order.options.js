// Order ke options aur status ke niyam. Frontend bhi yahi rakhta hai
// (agriquick-frontend/src/modules/orders/config/orderOptions.js) - dono saath badlo.

export const ORDER_STATUSES = ["PENDING", "CONFIRMED", "PROCESSING", "READY", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"];

// pickup: customer shop se le jayega; delivery: shop ghar pahunchayegi
export const FULFILLMENT_TYPES = ["pickup", "delivery"];

// online: customer ne app se diya; pos: dukaan ke counter par bana bill (pos module) - maal banate hi ghatta hai
export const ORDER_CHANNELS = ["online", "pos"];

// Customer ne checkout par kya chuna: cod (delivery / shop counter par) ya online (gateway se abhi).
// Asli payments (kai baar, kisi bhi tareeke se) aur paymentStatus / amountPaid payments module rakhta hai.
export const PAYMENT_METHODS = ["cod", "online"];
export const PAYMENT_STATUSES = ["PENDING", "PARTIALLY_PAID", "PAID", "FAILED", "REFUNDED"];

// Shop (order.manage) kis status se kahan le ja sakti hai. Cancel READY tak (maal shop se nikalne se pehle).
const common = {
  PENDING: ["CONFIRMED", "CANCELLED"],
  CONFIRMED: ["PROCESSING", "READY", "CANCELLED"],
  PROCESSING: ["READY", "CANCELLED"],
  DELIVERED: [],
  CANCELLED: [],
};
export const NEXT_STATUS = {
  pickup: { ...common, READY: ["DELIVERED", "CANCELLED"], OUT_FOR_DELIVERY: [] }, // pickup: READY -> customer ko diya
  delivery: { ...common, READY: ["OUT_FOR_DELIVERY", "CANCELLED"], OUT_FOR_DELIVERY: ["DELIVERED"] },
};

// Customer khud cancel kar sakta hai (shop ne kaam shuru karne se pehle)
export const CUSTOMER_CANCEL = ["PENDING", "CONFIRMED"];
// Shop discount de sakti hai: sirf confirm se pehle (CONFIRMED par invoice banta hai, uske baad total pakka)
export const DISCOUNT_STATUSES = ["PENDING"];

// Maal shop se nikla: in status par rakha hua stock asli bikri (stock -) banta hai, ek hi baar
export const STOCK_OUT_STATUSES = ["OUT_FOR_DELIVERY", "DELIVERED"];

// Ghar delivery ka charge (rupaye). .env: ORDER_DELIVERY_CHARGE=50 (default 0 = muft)
export const deliveryCharge = () => {
  const n = Number(process.env.ORDER_DELIVERY_CHARGE || 0);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : 0;
};

export const LIMITS = { note: 500, reason: 500, addresses: 10 }; // addresses: ek customer ke saved pate
