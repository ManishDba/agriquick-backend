// Dashboard widgets (config): kis dashboard par, default size, tareekh filter lagta hai ya nahi,
// kaun dekh sakta (permission / feature). Data kahan se aata hai: services/widgets.service.js (maujooda modules).
//   size: sm (1/3) | md (1/2) | lg (poori chaudai)     range: true -> from / to filter lagta hai
// Naya widget = yahan ek line + widgets.service mein loader + frontend mein renderer.

export const SIZES = ["sm", "md", "lg"];
export const DASHBOARDS = ["admin", "shop", "customer", "delivery"];

export const WIDGETS = {
  admin: [
    { key: "kpis", size: "lg", range: true },
    { key: "shopsStatus", size: "sm" },
    { key: "complaints", size: "sm", feature: "complaints" },
    { key: "activity", size: "sm", feature: "audit" },
    { key: "salesTrend", size: "lg", range: true, feature: "reports" },
    { key: "orderStatus", size: "md", range: true, feature: "orders" },
    { key: "topShops", size: "md", range: true, feature: "reports" },
    { key: "profit", size: "md", range: true, feature: "reports" },
    { key: "paymentMethods", size: "md", range: true, feature: "reports" },
    { key: "users", size: "md" },
    { key: "delivery", size: "md", range: true, feature: "delivery" },
    { key: "stock", size: "lg", feature: "inventory" },
    { key: "recentOrders", size: "lg", feature: "orders" },
  ],
  shop: [
    { key: "today", size: "lg", feature: "orders" },
    { key: "kpis", size: "lg", range: true, feature: "reports", permission: "report.view" },
    { key: "salesTrend", size: "lg", range: true, feature: "reports", permission: "report.view" },
    { key: "orderStatus", size: "md", range: true, feature: "orders", permission: "order.view" },
    { key: "stockAlerts", size: "md", feature: "inventory", permission: "inventory.view" },
    { key: "topProducts", size: "md", range: true, feature: "reports", permission: "report.view" },
    { key: "payments", size: "md", range: true, feature: "reports", permission: "report.view" },
    { key: "udhar", size: "md", feature: "khata", permission: "khata.view" },
    { key: "customers", size: "md", range: true, feature: "reports", permission: "report.view" },
    { key: "delivery", size: "md", range: true, feature: "delivery", permission: "delivery.assign" },
    { key: "recentOrders", size: "lg", feature: "orders", permission: "order.view" },
  ],
  customer: [
    { key: "summary", size: "lg", feature: "orders" },
    { key: "activeOrders", size: "md", feature: "orders" },
    { key: "pendingPayments", size: "md", feature: "collections" },
    { key: "recentOrders", size: "lg", range: true, feature: "orders" },
    { key: "wishlist", size: "lg", feature: "cart", customerKey: "wishlist", permission: "cart.manage" },
  ],
  delivery: [
    { key: "availability", size: "md", feature: "delivery" },
    { key: "performance", size: "md", feature: "delivery" },
    { key: "assignments", size: "lg", feature: "delivery" },
    { key: "completed", size: "lg", range: true, feature: "delivery" },
  ],
};
