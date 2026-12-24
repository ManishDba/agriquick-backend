// Audit log ke niyam: kaunse badlaav darj hon, kaunse field kabhi nahi (password / OTP / token / card...).

export const ACTIONS = ["CREATE", "UPDATE", "DELETE", "LOGIN", "LOGIN_FAILED", "LOGOUT", "PAYMENT", "ORDER", "STOCK"];

/**
 * Kin models ke badlaav (model ka naam -> { module, action?, ignore? }).
 *   action: is model ka har badlaav isi action mein (Payment -> PAYMENT, Order -> ORDER, StockMovement -> STOCK)
 *   ignore: in fields ka badlaav akela ho to darj nahi (shor: jaise stock ki maatra - wo StockMovement mein)
 * Yahan na ho = darj nahi (cart, notifications, GPS ping, OTP... jaise roz ke / nijee kaam).
 */
export const AUDITED_MODELS = {
  User: { module: "access", ignore: ["lastLoginAt", "tokenVersion", "themePreference", "language"] },
  Role: { module: "access" },
  Permission: { module: "access" },
  RolePermission: { module: "access" },
  Shop: { module: "shops" },
  AppSetting: { module: "theme" },
  Category: { module: "categories" },
  Brand: { module: "brands" },
  Supplier: { module: "suppliers" },
  SupplierTransaction: { module: "suppliers" },
  Product: { module: "products" },
  ProductVariant: { module: "products" },
  VariantShopPrice: { module: "products" },
  ProductImage: { module: "products" },
  InventorySetting: { module: "inventory" },
  StockItem: { module: "inventory", ignore: ["quantity", "reserved", "lastMovementAt"] },
  StockBatch: { module: "inventory", ignore: ["quantity", "expiryAlertStage"] },
  StockMovement: { module: "inventory", action: "STOCK" },
  PurchaseOrder: { module: "purchases", ignore: ["receivedValue", "returnedValue", "amountPaid", "paymentStatus"] },
  PurchaseReceipt: { module: "purchases", action: "STOCK" },
  PurchasePayment: { module: "purchases", action: "PAYMENT" },
  Order: { module: "orders", action: "ORDER", ignore: ["amountPaid", "paymentStatus", "returnTotal"] },
  Invoice: { module: "invoices" },
  Payment: { module: "payments", action: "PAYMENT" },
  SalesReturn: { module: "returns" },
  PurchaseReturn: { module: "returns" },
  ShopReturnSetting: { module: "returns" },
  KhataAccount: { module: "khata" },
  KhataEntry: { module: "khata" },
  ReminderSetting: { module: "collections" },
  DeliveryPartner: { module: "delivery", ignore: ["availabilityChangedAt", "locationConsentAt"] },
  OrderAssignment: { module: "delivery", ignore: ["otpAttempts", "otpGeneratedAt", "otpSentAt", "deliveryStatusAt"] },
  DeliveryProof: { module: "delivery" },
  ProductReview: { module: "reviews" },
  NotificationTemplate: { module: "notifications" },
  Expense: { module: "reports" },
  Offer: { module: "offers" },
  Complaint: { module: "complaints", ignore: ["lastActivityAt"] },
  Announcement: { module: "platform" },
  OtpSetting: { module: "auth" }, // secretsCipher apne aap "[REDACTED]"
  ShopPaymentSetting: { module: "payments" }, // shop ke bhugtan ke tareeke (secret "[REDACTED]")
  PaymentAccount: { module: "payments" }, // paisa lene ke khate (UPI / bank / counter)
};

export const MODULES = [...new Set(["auth", ...Object.values(AUDITED_MODELS).map((m) => m.module)])].sort();

/** Kabhi save nahi (naam mein ye ho to "[REDACTED]") */
export const SENSITIVE_KEY = /(password|passwd|otp|token|secret|cipher|hash|signature|cvv|card_?number|card_?no|apikey|api_key|pin$)/i;
/** Payment ke reference: sirf aakhri 4 (UPI ref, gateway id) */
export const MASKED_KEYS = ["transactionId", "gatewayOrderId", "gatewayPaymentId", "reference", "supplierInvoiceNo"];
/** Badlaav ginne mein kabhi nahi */
export const ALWAYS_IGNORE = ["createdAt", "updatedAt"];

export const LIMITS = { value: 500, fields: 60, exportRows: 5000 };
