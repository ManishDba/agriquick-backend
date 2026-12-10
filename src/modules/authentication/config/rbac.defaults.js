// Shuruaati roles aur permissions. Ye sirf SEED hai: asli source database hai.
// Naya role/permission jodna ho to yahan jodo aur `npm run db:setup` chalao,
// ya baad mein admin panel se database mein jodo. Auth code badalna nahi padega.

export const DEFAULT_PERMISSIONS = [
  { key: "category.manage", group: "category", description: "Categories banana/badalna (platform: global, shop: apni)" },
  { key: "product.create", group: "product", description: "Naya product banana" },
  { key: "product.update", group: "product", description: "Product badalna" },
  { key: "order.view", group: "order", description: "Orders dekhna (role scope ke hisaab se)" },
  { key: "order.create", group: "order", description: "Order dena" },
  { key: "order.manage", group: "order", description: "Order status sambhalna" },
  { key: "delivery.assign", group: "delivery", description: "Delivery partner assign karna" },
  { key: "delivery.update", group: "delivery", description: "Delivery status update karna" },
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
      "product.create",
      "product.update",
      "order.view",
      "order.manage",
      "delivery.assign",
      "delivery.update",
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
    permissions: ["order.view", "order.create"],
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
