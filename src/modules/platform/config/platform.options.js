// Super Admin panel ke niyam

// Ye modules runtime par band nahi ho sakte (app ki neev / suraksha)
export const CORE_MODULES = ["health", "shops", "authentication", "access", "notifications", "platform", "audit"];

// Subscription plans (future-ready: abhi billing nahi; super admin shop ka plan set karta hai)
export const PLANS = [
  { key: "free", priceMonthly: 0, limits: { products: 100, staff: 2 } },
  { key: "basic", priceMonthly: 499, limits: { products: 1000, staff: 5 } },
  { key: "pro", priceMonthly: 1499, limits: { products: null, staff: null } },
];
export const PLAN_KEYS = PLANS.map((p) => p.key);
export const PLAN_STATUSES = ["trial", "active", "past_due", "cancelled", "expired"];

// Platform ki aam settings (AppSetting "platform.general")
export const GENERAL_DEFAULTS = {
  platformName: "AgriQuick",
  supportEmail: "",
  supportPhone: "",
  defaultLanguage: "hi",
  allowShopSelfSignup: false,
  maintenanceMessage: "",
};

export const ANNOUNCE_ROLES = ["SHOP_ADMIN", "CUSTOMER", "DELIVERY_PARTNER"];
export const ANNOUNCE_CHANNELS = ["IN_APP", "EMAIL", "SMS", "WHATSAPP"];
export const LIMITS = { title: 120, message: 1000, text: 200 };
