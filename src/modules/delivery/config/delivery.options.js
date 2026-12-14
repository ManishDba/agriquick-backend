// Delivery partner ke options. Frontend bhi yahi rakhta hai
// (agriquick-frontend/src/modules/delivery/config/deliveryOptions.js) - dono saath badlo.

export const PARTNER_ROLE_KEY = "DELIVERY_PARTNER";

// Abhi kaam le sakta hai? AVAILABLE (khaali), BUSY (delivery chal rahi, apne aap), OFFLINE (chhutti / band)
export const AVAILABILITY = ["AVAILABLE", "BUSY", "OFFLINE"];
// Kaagaz (licence, gaadi) jaanche gaye?
export const VERIFICATION = ["PENDING", "VERIFIED", "REJECTED"];
export const VEHICLE_TYPES = ["bicycle", "bike", "scooter", "auto", "tempo", "pickup", "tractor", "other"];
export const ACCOUNT_STATUSES = ["active", "inactive", "blocked"];

// Order in status mein partner ke paas "chal rahi" delivery
export const ACTIVE_ORDER_STATUSES = ["CONFIRMED", "PROCESSING", "READY", "OUT_FOR_DELIVERY"];
// In status tak order assign / hataya ja sakta hai (maal nikalne se pehle)
export const ASSIGNABLE_STATUSES = ["CONFIRMED", "PROCESSING", "READY"];

export const LIMITS = { address: 255, note: 500 };

// ---------- Order assignment ----------
// PENDING (partner ko bheja, jawab baaki) -> ACCEPTED (maana) -> COMPLETED (pahuncha)
//                                       -> REJECTED (mana kiya, order phir khaali)
// CANCELLED: shop ne hataya / doosre ko diya / order cancel
// FAILED: raste mein delivery fail (maal wapas dukaan, order phir khaali)
export const ASSIGNMENT_STATUSES = ["PENDING", "ACCEPTED", "REJECTED", "CANCELLED", "COMPLETED", "FAILED"];
export const ACTIVE_ASSIGNMENT = ["PENDING", "ACCEPTED"]; // ek order par ek hi (DB partial unique index)

// Ek partner ke paas ek saath kitne (PENDING + ACCEPTED). .env DELIVERY_MAX_ACTIVE (default 5)
export const maxActiveAssignments = () => {
  const n = Number.parseInt(process.env.DELIVERY_MAX_ACTIVE, 10);
  return Number.isInteger(n) && n >= 1 && n <= 50 ? n : 5;
};

// ---------- Delivery tracking ----------
// Assignment par delivery ki haalat (order ke status se alag, zyada baarik):
// ASSIGNED -> ACCEPTED -> PICKED_UP (order OUT_FOR_DELIVERY, stock bika) -> IN_TRANSIT -> ARRIVING -> DELIVERED
//                                     PICKED_UP / IN_TRANSIT / ARRIVING -> FAILED (maal wapas, order READY)
export const DELIVERY_STATUSES = ["ASSIGNED", "ACCEPTED", "PICKED_UP", "IN_TRANSIT", "ARRIVING", "DELIVERED", "FAILED"];
// Partner khud kya laga sakta hai (ASSIGNED / ACCEPTED: assign + accept se). Beech ke kadam chhod sakta hai.
export const DELIVERY_FLOW = {
  ACCEPTED: ["PICKED_UP"],
  PICKED_UP: ["IN_TRANSIT", "ARRIVING", "DELIVERED", "FAILED"],
  IN_TRANSIT: ["ARRIVING", "DELIVERED", "FAILED"],
  ARRIVING: ["DELIVERED", "FAILED"],
};
export const PARTNER_STATUS_CHOICES = ["PICKED_UP", "IN_TRANSIT", "ARRIVING", "DELIVERED", "FAILED"];
// In haalat mein partner raste par: customer ko uski live location (sahmati ho to)
export const ON_THE_WAY = ["PICKED_UP", "IN_TRANSIT", "ARRIVING"];
// Fail ki wajah (OTHER par note zaroori)
export const FAILURE_REASONS = ["CUSTOMER_UNAVAILABLE", "WRONG_ADDRESS", "REFUSED", "PAYMENT_ISSUE", "VEHICLE_BREAKDOWN", "WEATHER", "OTHER"];

// GPS: ek ping kam se kam itne second baad (zyada aaye to chhod do); itni der purani location "purani" (stale)
export const LOCATION_MIN_INTERVAL_SEC = 10;
export const LOCATION_STALE_SEC = 5 * 60;
// Partner ki location kitne ghante rakhein (phir mita do). .env LOCATION_RETENTION_HOURS (default 24)
export const locationRetentionHours = () => {
  const n = Number.parseInt(process.env.LOCATION_RETENTION_HOURS, 10);
  return Number.isInteger(n) && n >= 1 && n <= 720 ? n : 24;
};
export const TRAIL_LIMIT = 500;

// Customer ko SMS / WhatsApp / email kin kadmon par: notifications ke templates (delivery.status.*) + user ki pasand

// ---------- Delivery proof & confirmation ----------
// Ghar delivery ka "pahuncha" sirf proof ke saath (customer ka OTP + receiver). .env DELIVERY_PROOF_REQUIRED=false
// se purana seedha "pahuncha" (bina OTP) - sirf jaanch / chhoti dukaan ke liye.
export const deliveryProofRequired = () => (process.env.DELIVERY_PROOF_REQUIRED || "true").toLowerCase() !== "false";
// Photo zaroori? .env DELIVERY_PHOTO_REQUIRED=true (default: nahi)
export const deliveryPhotoRequired = () => (process.env.DELIVERY_PHOTO_REQUIRED || "false").toLowerCase() === "true";
const intEnv = (name, def, min, max) => {
  const n = Number.parseInt(process.env[name], 10);
  return Number.isInteger(n) && n >= min && n <= max ? n : def;
};
// OTP: kitne ank (default 4, farmer phone par aasaani se bata sake), kitni galat koshish (default 5) phir band
export const otpLength = () => intEnv("DELIVERY_OTP_LENGTH", 4, 4, 8);
export const otpMaxAttempts = () => intEnv("DELIVERY_OTP_MAX_ATTEMPTS", 5, 3, 10);
export const MAX_PROOF_PHOTOS = 3;
// Saaman kisne liya
export const RECEIVER_RELATIONS = ["SELF", "FAMILY", "NEIGHBOUR", "WORKER", "GUARD", "OTHER"];
export const PROOF_LIMITS = { receiverName: 100, note: 500 };
