// Shop admin ki "shuru kaise karein" guide: dukaan chalane ke steps kram se, har step ho gaya ya nahi (asli ginti se).
// Kram: dukaan ki jaankari -> categories -> brands -> products -> supplier -> stock -> delivery partner -> pehla order.
// Sirf shop ke log (apni shop); platform ke liye guide nahi (wahan Admin panel hai).
import { QueryTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import AppError from "../../../core/AppError.js";

/** Step: key, kahan jaana (frontend href), kis permission se kar sakte, optional = zaroori nahi */
const STEPS = [
  { key: "shopProfile", href: "/dashboard/shops", permission: "shop.view" },
  { key: "categories", href: "/dashboard/categories", permission: "category.manage" }, // bina category product nahi banta
  { key: "brands", href: "/dashboard/brands", permission: "brand.manage", optional: true },
  { key: "products", href: "/dashboard/products", anyPermission: ["product.create", "product.update"] },
  { key: "suppliers", href: "/dashboard/suppliers", permission: "supplier.manage" },
  { key: "stock", href: "/dashboard/purchases", permission: "purchase.view", alt: { href: "/dashboard/inventory", permission: "inventory.view" } },
  { key: "deliveryPartners", href: "/dashboard/delivery-partners", permission: "delivery.manage", optional: true },
  { key: "firstOrder", href: "/dashboard/orders", permission: "order.view" },
];

const COUNTS_SQL = `
  SELECT
    (SELECT (phone IS NOT NULL AND phone <> '' AND address IS NOT NULL AND address <> '' AND pincode IS NOT NULL AND pincode <> '')::int FROM shops WHERE id = :shopId) AS "shopProfile",
    (SELECT COUNT(*)::int FROM categories WHERE status = 'active' AND (shop_id IS NULL OR shop_id = :shopId)) AS categories,
    (SELECT COUNT(*)::int FROM brands WHERE status = 'active' AND (shop_id IS NULL OR shop_id = :shopId)) AS brands,
    (SELECT COUNT(*)::int FROM products p WHERE p.status = 'active' AND (p.shop_id = :shopId OR (p.shop_id IS NULL AND EXISTS (
       SELECT 1 FROM product_variants v WHERE v.product_id = p.id AND (
         EXISTS (SELECT 1 FROM variant_shop_prices sp WHERE sp.variant_id = v.id AND sp.shop_id = :shopId)
         OR EXISTS (SELECT 1 FROM stock_items si WHERE si.variant_id = v.id AND si.shop_id = :shopId)))))) AS products,
    (SELECT COUNT(*)::int FROM suppliers WHERE shop_id = :shopId) AS suppliers,
    (SELECT COUNT(*)::int FROM stock_items WHERE shop_id = :shopId AND quantity > 0) AS stock,
    (SELECT COUNT(*)::int FROM users u JOIN roles r ON r.id = u.role_id WHERE r.key = 'DELIVERY_PARTNER' AND u.shop_id = :shopId AND u.status = 'active') AS "deliveryPartners",
    (SELECT COUNT(*)::int FROM orders WHERE shop_id = :shopId) AS "firstOrder"`;

export const getSetupGuide = async (actor) => {
  if (actor.role.scope !== "shop" || !actor.shopId) throw new AppError("Setup guide is for shop staff", 403, { code: "SHOP_ONLY" });
  const [counts] = await sequelize.query(COUNTS_SQL, { replacements: { shopId: Number(actor.shopId) }, type: QueryTypes.SELECT });
  const steps = STEPS.map((s, i) => ({ ...s, number: i + 1, count: counts[s.key] ?? 0, done: (counts[s.key] ?? 0) > 0 }));
  const required = steps.filter((s) => !s.optional);
  const next = steps.find((s) => !s.done && !s.optional) || steps.find((s) => !s.done) || null;
  return { steps, done: required.filter((s) => s.done).length, total: required.length, complete: required.every((s) => s.done), next: next?.key || null };
};
