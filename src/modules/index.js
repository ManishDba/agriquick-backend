// Module registry: app ke saare modules ki list.
// Naya module banane ke baad bas yahan import karke list mein jodo.

import health from "./health/index.js";
import shops from "./shops/index.js";
import authentication from "./authentication/index.js";
import access from "./access/index.js";
import theme from "./theme/index.js";
import categories from "./categories/index.js";
import brands from "./brands/index.js";
import suppliers from "./suppliers/index.js";
import products from "./products/index.js";
import inventory from "./inventory/index.js";
import purchases from "./purchases/index.js";
import cart from "./cart/index.js";
import orders from "./orders/index.js";
import invoices from "./invoices/index.js";
import payments from "./payments/index.js";
import returns from "./returns/index.js";
import khata from "./khata/index.js";
import pos from "./pos/index.js";
import collections from "./collections/index.js";
import notifications from "./notifications/index.js";
import delivery from "./delivery/index.js";
import reviews from "./reviews/index.js";
import reports from "./reports/index.js";
import dashboard from "./dashboard/index.js";
import audit from "./audit/index.js";
import offers from "./offers/index.js";
import complaints from "./complaints/index.js";
import platform from "./platform/index.js";

const modules = [
  health,
  shops,
  authentication,
  access, // users, roles, permissions (FEATURE_ACCESS=false se band)
  theme, // platform + shop theme (FEATURE_THEME=false se band)
  categories, // nested categories, global + shop (FEATURE_CATEGORIES=false se band)
  brands, // global + shop brands (FEATURE_BRANDS=false se band)
  suppliers, // shop ke suppliers + khata (FEATURE_SUPPLIERS=false se band)
  products, // global catalog + shop products, variants, shop daam (FEATURE_PRODUCTS=false se band)
  inventory, // shop-wise stock, itihaas, low stock (FEATURE_INVENTORY=false se band)
  purchases, // purchase orders + maal aana (FEATURE_PURCHASES=false se band)
  cart, // customer ki cart + wishlist (FEATURE_CART=false se band)
  orders, // cart se order, status, itihaas (FEATURE_ORDERS=false se band)
  invoices, // GST invoice + PDF, order confirm par apne aap (FEATURE_INVOICES=false se band)
  payments, // order ke payments, refund, online gateway, receipt (FEATURE_PAYMENTS=false se band)
  pos, // counter billing: barcode scan, batch, cash / udhaar / online (FEATURE_POS=false se band)
  returns, // maal wapsi: supplier ko / grahak se, refund ya khata (FEATURE_RETURNS=false se band)
  khata, // customer khata / udhar, ledger, statement (FEATURE_KHATA=false se band)
  collections, // payment history + due reminders (FEATURE_COLLECTIONS=false se band)
  notifications, // app ke andar suchnayein (bell)
  delivery, // delivery partners, order assign, partner ki deliveries (FEATURE_DELIVERY=false se band)
  reviews, // customer reviews + ratings, shop ka jawab, moderation (FEATURE_REVIEWS=false se band)
  reports, // reports & analytics + kharche, PDF / Excel (FEATURE_REPORTS=false se band)
  dashboard, // role-wise dashboards + widgets + user ki banawat (FEATURE_DASHBOARD=false se band)
  audit, // activity + audit logs (sirf padhna; likhna apne aap) (FEATURE_AUDIT=false se band)
  offers, // offers / promotions (FEATURE_OFFERS=false se band)
  complaints, // customer complaints / support (FEATURE_COMPLAINTS=false se band)
  platform, // super admin panel: settings, modules switch, plans, announcements (hamesha chalu, sirf SUPER_ADMIN)
];

export default modules;
