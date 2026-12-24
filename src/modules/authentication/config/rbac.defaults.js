// Shuruaati roles aur permissions. Ye sirf SEED hai: asli source database hai.
// Naya role/permission jodna ho to yahan jodo aur `npm run db:setup` chalao,
// ya baad mein admin panel se database mein jodo. Auth code badalna nahi padega.

export const DEFAULT_PERMISSIONS = [
  { key: "category.manage", group: "category", description: "Categories banana/badalna (platform: global, shop: apni)" },
  { key: "brand.manage", group: "brand", description: "Brands banana/badalna (platform: global, shop: apne)" },
  { key: "supplier.manage", group: "supplier", description: "Suppliers aur unka khata (platform: sab, shop: apne)" },
  { key: "product.create", group: "product", description: "Naya product banana" },
  { key: "product.update", group: "product", description: "Product badalna" },
  { key: "inventory.view", group: "inventory", description: "Stock aur uska itihaas dekhna (apni shop)" },
  { key: "inventory.manage", group: "inventory", description: "Stock jodna/ghatana/ginti, min level, stock settings" },
  { key: "purchase.view", group: "purchase", description: "Purchase orders dekhna (apni shop)" },
  { key: "purchase.manage", group: "purchase", description: "Purchase order banana, maal lena, supplier payment" },
  { key: "cart.manage", group: "cart", description: "Apni cart aur wishlist (customer, har shop ki alag)" },
  { key: "invoice.view", group: "invoice", description: "Invoice (bill) dekhna aur PDF (customer apne, shop admin apni shop ke)" },
  { key: "invoice.manage", group: "invoice", description: "Purane order ka invoice banana" },
  { key: "payment.view", group: "payment", description: "Payments aur receipt dekhna (customer apne, shop admin apni shop ke)" },
  { key: "payment.manage", group: "payment", description: "Payment darj karna (cash, UPI, card, bank, udhaar) aur refund" },
  { key: "return.view", group: "return", description: "Maal wapsi (sales / purchase return) aur receipt dekhna (apni shop)" },
  { key: "return.manage", group: "return", description: "Maal wapsi darj karna, refund confirm, wapsi chalu / band (platform sab, shop apni)" },
  { key: "khata.view", group: "khata", description: "Khata (udhar) dekhna aur statement (customer apna, shop admin apni shop ke)" },
  { key: "khata.manage", group: "khata", description: "Khata kholna, udhar / payment / adjustment darj karna" },
  { key: "reminder.send", group: "khata", description: "Baaki paise ke reminder (WhatsApp / SMS / Email) bhejna aur unki settings" },
  { key: "order.view", group: "order", description: "Orders dekhna (role scope ke hisaab se)" },
  { key: "order.create", group: "order", description: "Order dena" },
  { key: "order.manage", group: "order", description: "Order status sambhalna" },
  { key: "delivery.manage", group: "delivery", description: "Delivery partners banana, badalna, verify, band karna (platform sab, shop apne)" },
  { key: "delivery.assign", group: "delivery", description: "Delivery partner assign karna" },
  { key: "delivery.update", group: "delivery", description: "Delivery status update karna" },
  { key: "notification.manage", group: "notification", description: "Suchna ke templates (platform) aur EMAIL / SMS / WhatsApp ka itihaas + dobara bhejna (shop admin apni shop ka)" },
  { key: "review.create", group: "review", description: "Khareede (poore hue order ke) product ka review likhna / badalna / mitana" },
  { key: "review.reply", group: "review", description: "Apni shop ke reviews dekhna aur jawab dena" },
  { key: "review.moderate", group: "review", description: "Galat reviews chhupana / wapas dikhana (platform)" },
  { key: "report.view", group: "report", description: "Reports & analytics dekhna + PDF / Excel (platform sab shops, shop admin apni)" },
  { key: "expense.manage", group: "report", description: "Shop ke kharche darj karna / badalna / hatana" },
  { key: "audit.view", group: "audit", description: "Activity / audit logs dekhna + export (platform sab, shop admin apni shop)" },
  { key: "offer.manage", group: "offer", description: "Offers / promotions sambhalna (platform sab, shop admin apni shop)" },
  { key: "complaint.create", group: "complaint", description: "Shikayat karna aur apni shikayatein dekhna (customer)" },
  { key: "complaint.manage", group: "complaint", description: "Shikayatein dekhna, jawab, haalat (platform sab, shop admin apni shop)" },
  { key: "user.view", group: "user", description: "Users dekhna" },
  { key: "user.manage", group: "user", description: "Users banana/block karna" },
  { key: "role.manage", group: "user", description: "Roles aur permissions sambhalna" },
  { key: "shop.view", group: "shop", description: "Shop ki jaankari dekhna (scope ke hisaab se)" },
  { key: "shop.update", group: "shop", description: "Shop ki jaankari/logo badalna (scope ke hisaab se)" },
  { key: "shop.manage", group: "shop", description: "Shops banana aur chalu/band karna (platform)" },
  { key: "theme.platform.manage", group: "theme", description: "Platform theme badalna" },
  { key: "theme.shop.manage", group: "theme", description: "Apni shop ki branding badalna" },
];

export const ROLE_KEYS = {
  SUPER_ADMIN: "SUPER_ADMIN",
  SHOP_ADMIN: "SHOP_ADMIN",
  CUSTOMER: "CUSTOMER",
  DELIVERY_PARTNER: "DELIVERY_PARTNER",
};

export const DEFAULT_ROLES = [
  {
    key: ROLE_KEYS.SUPER_ADMIN,
    name: "Super Admin",
    scope: "platform",
    permissions: "*", // saari permissions
  },
  {
    key: ROLE_KEYS.SHOP_ADMIN,
    name: "Shop Admin",
    scope: "shop",
    permissions: [
      "category.manage", // sirf apni shop ki (global padh sakta hai)
      "brand.manage", // sirf apni shop ke (global padh sakta hai)
      "supplier.manage", // sirf apni shop ke
      "product.create",
      "product.update",
      "inventory.view",
      "inventory.manage",
      "purchase.view",
      "purchase.manage",
      "order.view",
      "order.manage",
      "invoice.view",
      "invoice.manage",
      "payment.view",
      "payment.manage",
      "return.view",
      "return.manage", // sirf apni shop ki wapsi + setting
      "khata.view",
      "khata.manage",
      "reminder.send",
      "delivery.manage",
      "delivery.assign",
      "delivery.update",
      "notification.manage", // sirf apni shop ka outbox (templates platform ke)
      "review.reply", // apni shop ke reviews par jawab
      "report.view", // sirf apni shop ki reports
      "expense.manage",
      "audit.view", // sirf apni shop ke logs
      "offer.manage", // apni shop ke offers
      "complaint.manage", // apni shop ki shikayatein
      "user.view",
      "user.manage", // sirf apni shop ke delivery partners
      "shop.view", // sirf apni shop
      "shop.update", // sirf apni shop (status nahi)
      "theme.shop.manage",
    ],
  },
  {
    key: ROLE_KEYS.CUSTOMER,
    name: "Customer",
    scope: "self",
    permissions: ["cart.manage", "order.view", "order.create", "invoice.view", "payment.view", "khata.view", "review.create", "complaint.create"],
  },
  {
    key: ROLE_KEYS.DELIVERY_PARTNER,
    name: "Delivery Partner",
    scope: "shop",
    permissions: ["order.view", "delivery.update"],
  },
];

// Naye email se pehli baar login karne wala user ye role paata hai
export const SELF_SIGNUP_ROLE = ROLE_KEYS.CUSTOMER;
