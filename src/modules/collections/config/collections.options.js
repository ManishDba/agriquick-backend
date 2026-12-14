// Payment history + due reminders ke options. Frontend bhi yahi rakhta hai
// (agriquick-frontend/src/modules/collections/config/collectionsOptions.js) - dono saath badlo.

// History (order payments + khata wasooli ek jagah) ki haalat
export const HISTORY_STATUSES = ["PAID", "PENDING", "FAILED", "REFUNDED", "REVERSED"];
export const HISTORY_SOURCES = ["order", "khata"];
export const HISTORY_METHODS = ["CASH", "UPI", "CARD", "ONLINE", "BANK_TRANSFER", "UDHAAR", "OTHER"];

// Dues list
export const DUE_FILTERS = ["overdue", "upcoming", "all"];

// Reminder ke raste aur haalat
export const CHANNELS = ["whatsapp", "sms", "email"];
export const REMINDER_STATUSES = ["QUEUED", "SENT", "DELIVERED", "FAILED"];
export const REMINDER_REASONS = ["manual", "before_due", "overdue"];
export const LANGUAGES = ["hi", "en"];

// Shop ki reminder settings (row na ho to ye)
export const DEFAULT_SETTINGS = {
  channels: ["whatsapp", "sms"], // shop ne kaunse chalu kiye
  autoEnabled: false, // apne aap reminder
  beforeDueDays: 2, // due date se itne din pehle
  overdueEveryDays: 7, // overdue par har itne din
  language: "hi",
};

// Apne aap reminder sirf in ghanton mein (India ka samay): raat ko message nahi
export const AUTO_HOURS = { start: 9, end: 20 };

// Scheduler kitne minute par (.env REMINDER_SWEEP_MINUTES, default 60; REMINDER_AUTO=off se band)
export const sweepMinutes = () => {
  const n = Number.parseInt(process.env.REMINDER_SWEEP_MINUTES, 10);
  return Number.isInteger(n) && n >= 5 ? n : 60;
};

export const LIMITS = { note: 300, beforeDueDays: 30, overdueEveryDays: 60, reportRows: 2000 };
