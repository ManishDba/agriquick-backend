// Development/testing ke demo accounts (npm run db:seed-demo): har role ka ek.
// Email domain @agriquick.local: asli inbox nahi, sirf dev login se khulte hain.
// List badli to seed script DB ko isi list jaisa kar deta hai (extra demo accounts hat jaate hain).

export const DEMO_SHOPS = {
  main: { slug: "agriquick", name: "AgriQuick" }, // db:setup wali default shop
};

export const DEMO_USERS = [
  { email: "superadmin@agriquick.local", name: "Demo Super Admin", roleKey: "SUPER_ADMIN", shop: null },
  { email: "shopadmin@agriquick.local", name: "Ramesh Kulkarni", roleKey: "SHOP_ADMIN", shop: "main" },
  { email: "delivery@agriquick.local", name: "Suresh Patil", roleKey: "DELIVERY_PARTNER", shop: "main" },
  { email: "customer@agriquick.local", name: "Kavita Shinde", roleKey: "CUSTOMER", shop: "main" },
];
