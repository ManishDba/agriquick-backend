// Configurable: koi bhi module .env se band/chalu karo
//   FEATURE_PRODUCTS=false  -> products module band (pakka: server par route hi nahi lagta)
// Agar variable nahi likha, to module chalu (default: enabled)
// Upar se super admin runtime par band kar sakta hai (platform module -> setFeatureOverrides): .env mein band
// module ko yahan se chalu nahi kar sakte.

let overrides = {};

/** Platform settings se (super admin): { reviews: false, ... } */
export const setFeatureOverrides = (map) => {
  overrides = { ...(map || {}) };
};

/** Sirf .env (server start par route lage ya nahi) */
export const isFeatureEnvEnabled = (moduleName) => {
  const value = process.env[`FEATURE_${moduleName.toUpperCase()}`];
  if (value === undefined) return true;
  return value.toLowerCase() === "true";
};

// ---------- shop-wise (super admin tay kare ki kis shop ko kaunsa module mile) ----------
// Jo yahan hain wahi shop ke liye band ho sakte hain; baaki (products, orders, payments...) har shop ko hamesha.
// Value = inke bina nahi chalta (wo band to ye bhi band).
export const SHOP_MODULES = {
  cart: [], // online dukaan: catalog, cart, checkout
  pos: ["invoices"],
  invoices: [],
  returns: ["invoices"],
  khata: [],
  collections: [],
  suppliers: [],
  purchases: ["suppliers"],
  brands: [],
  delivery: [],
  reviews: [],
  offers: [],
  complaints: [],
  reports: [],
  theme: [],
};

// Grahak ke app mein kya dikhe (shop admin apni shop, super admin koi bhi). Value = kis module ka hissa (wo shop ko na mila
// ho to ye bhi nahi). Module wale naam (khata, reviews...) grahak ke liye API par bhi rukte hain; staff ko dikhte rehte hain.
export const CUSTOMER_FEATURES = {
  home_banner: "cart",
  home_categories: "cart",
  home_trust: "cart",
  home_featured: "cart",
  home_seasonal: "cart",
  offers: "offers",
  stock_count: "cart", // "12 bache" ki ginti (na dikhe to sirf "In stock")
  reviews: "reviews",
  wishlist: "cart",
  shop_contact: "cart", // dukaan ka phone / email
  invoices: "invoices",
  khata: "khata",
  collections: "collections", // payment history + baaki
  delivery: "delivery", // delivery tracking
  complaints: "complaints",
};

let shopOff = new Map(); // shopId -> Set(band modules)
let customerHidden = new Map(); // shopId -> Set(grahak se chhupi cheezein)
/** shops module DB se bharta hai: [{ id, modulesOff, customerHidden }] */
export const setShopFeatures = (shops) => {
  shopOff = new Map(shops.map((s) => [Number(s.id), new Set(s.modulesOff)]));
  customerHidden = new Map(shops.map((s) => [Number(s.id), new Set(s.customerHidden)]));
};

/** Is shop ke grahak ko ye dikhe? */
export const customerSees = (key, shopId) => !customerHidden.get(Number(shopId))?.has(key);

/** Shop ko ye module diya hai? off: shop ke band modules (na do to yaad rakhi list) */
export const shopHasModule = (moduleName, shopId, off = shopOff.get(Number(shopId))) =>
  !off || !(moduleName in SHOP_MODULES) || (!off.has(moduleName) && SHOP_MODULES[moduleName].every((m) => shopHasModule(m, shopId, off)));

/** .env + super admin ka runtime switch; shopId do to us shop ko diya hai ya nahi, ye bhi */
export const isFeatureEnabled = (moduleName, shopId = null) => isFeatureEnvEnabled(moduleName) && overrides[moduleName] !== false && (shopId == null || shopHasModule(moduleName, shopId));

/** Is user ke liye chalu? platform: sab; staff: shop ko diya ho; grahak / guest ({ shopId }): shop ne dikhaya bhi ho */
export const isFeatureEnabledFor = (actor, moduleName) => {
  const scope = actor?.role?.scope;
  if (scope === "platform") return isFeatureEnabled(moduleName);
  return isFeatureEnabled(moduleName, actor?.shopId) && (scope === "shop" || customerSees(moduleName, actor?.shopId));
};
