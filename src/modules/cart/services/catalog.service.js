import { QueryTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import { Shop } from "../../shops/index.js";
import { Product, ProductImage } from "../../products/index.js";
import { InventorySetting, expiredQtySql } from "../../inventory/index.js";
import { descendantIds } from "../../categories/index.js";
import AppError from "../../../core/AppError.js";
import { mrpOffer } from "../../../core/pricing.js";
import { CUSTOMER_FEATURES, customerSees, isFeatureEnabled } from "../../../config/features.js";
import { CartItem, WishlistItem } from "../models/index.js";
import { LIMITS } from "../config/cart.options.js";
import { searchTermGroups } from "./searchTerms.service.js";

// Customer ki taraf se shop ka maal: ek hi jagah se daam + stock + bikta hai ya nahi.
// Cart, wishlist aur catalog teeno isi se (niyam ek jagah):
//   daam      = shop ka apna (global product par VariantShopPrice) warna catalog daam (products module jaisa)
//   stock     = quantity - expired batches - reserved (inventory module jaisa); shop "minus stock" chalu rakhe to stock rok
//               nahi (par expired maal pada ho to rok rehti hai: expired ki jagah bikri nahi)
//   bikta hai = product + pack chalu, shop ne "hamari shop mein nahi" (isAvailable false) na kiya ho,
//               daam aur GST tay hon (asli catalog mein anuman se nahi bharte)
//   shop mein hai = shop ka apna product, ya global jiska shop ne apna daam rakha / stock rakha (warna customer ko nahi dikhta)

// SQL tukde (p = products, v = variants, sp = shop ka daam, s = shop ka stock)
const CARRIED = "(p.shop_id IS NOT NULL OR sp.id IS NOT NULL OR s.id IS NOT NULL)";
const PRICED = "(COALESCE(sp.selling_price, v.selling_price) IS NOT NULL AND p.gst_rate IS NOT NULL)";

const EXPIRED = expiredQtySql("s");
const STOCK = `(COALESCE(s.quantity, 0) - ${EXPIRED} - COALESCE(s.reserved, 0))`;

const money = (v) => Math.round(Number(v || 0) * 100) / 100;
const qty = (v) => Math.round(Number(v || 0) * 1000) / 1000;
const escapeLike = (text) => text.replace(/[%_\\]/g, "\\$&");

// ---------- shop ----------
/**
 * Kis shop se khareedna: di gayi, warna user ki apni shop. Shop chalu honi chahiye.
 * Customer kisi bhi chalu shop se khareed sakta hai (har shop ki cart alag).
 */
export const resolveShoppingShop = async (actor, shopId) => {
  const id = shopId ?? actor.shopId;
  if (!id) throw new AppError("Please choose a shop", 400, { code: "SHOP_REQUIRED" });
  const shop = await Shop.findOne({ where: { id, status: "active" }, attributes: ["id"] });
  if (!shop) throw new AppError("Shop not found", 404, { code: "SHOP_NOT_FOUND" });
  if (!isFeatureEnabled("cart", shop.id)) throw new AppError("This feature is turned off", 404, { code: "MODULE_DISABLED" }); // is shop ki online dukaan band
  return shop.id;
};

/** Khareedne layak (chalu) shops: customer shop chunne ke liye */
export const listShoppingShops = async () => {
  const shops = await Shop.findAll({
    where: { status: "active" },
    attributes: ["id", "name", "city", "state", "logoUrl"],
    order: [["name", "ASC"]],
  });
  return shops.filter((s) => isFeatureEnabled("cart", s.id)).map((s) => ({ id: s.id, name: s.name, city: s.city, state: s.state, logoUrl: s.logoUrl }));
};

/** Shop minus stock mein bech sakti hai? (inventory setting) */
export const allowsNegativeStock = async (shopId, transaction) =>
  Boolean((await InventorySetting.findByPk(shopId, { transaction }))?.allowNegativeStock);

// ---------- pack (variant) ki jaankari ----------
const variantSql = (filter) => `
  SELECT v.id AS "variantId", v.name AS "variantName", v.pack_size AS "packSize", v.status AS "variantStatus", v.sku,
         p.id AS "productId", p.name AS "productName", p.slug, p.unit, p.gst_rate AS "gstRate",
         p.tax_inclusive AS "taxInclusive", p.status AS "productStatus",
         b.id AS "brandId", b.name AS "brandName", c.id AS "categoryId", c.name AS "categoryName",
         (SELECT i.url FROM product_images i WHERE i.product_id = p.id ORDER BY i.sort_order, i.id LIMIT 1) AS image,
         (SELECT i.alt_text FROM product_images i WHERE i.product_id = p.id ORDER BY i.sort_order, i.id LIMIT 1) AS "imageAlt",
         COALESCE(sp.selling_price, v.selling_price) AS price, COALESCE(sp.mrp, v.mrp) AS mrp,
         (COALESCE(sp.is_available, TRUE) AND ${CARRIED} AND ${PRICED}) AS "shopAvailable",
         ${CARRIED} AS carried,
         ${STOCK} AS stock, ${EXPIRED} AS expired
  FROM products p
  JOIN product_variants v ON v.product_id = p.id
  LEFT JOIN brands b ON b.id = p.brand_id
  LEFT JOIN categories c ON c.id = p.category_id
  LEFT JOIN variant_shop_prices sp ON sp.variant_id = v.id AND sp.shop_id = :shopId AND p.shop_id IS NULL
  LEFT JOIN stock_items s ON s.variant_id = v.id AND s.shop_id = :shopId
  WHERE (p.shop_id IS NULL OR p.shop_id = :shopId) AND ${filter}
  ORDER BY p.id, v.sort_order, v.id`;

/**
 * Shop ke hisaab se packs: { variantIds } ya { productIds }. Doosri shop ke product nahi aate.
 * Har row: daam, stock, product/brand/category, tasveer.
 */
export const loadVariantRows = async (shopId, { variantIds, productIds }, transaction) => {
  const ids = variantIds ?? productIds;
  if (!ids.length) return [];
  const rows = await sequelize.query(variantSql(variantIds ? "v.id IN (:ids)" : "p.id IN (:ids)"), {
    replacements: { shopId, ids },
    type: QueryTypes.SELECT,
    transaction,
  });
  return rows.map((r) => ({
    ...r,
    packSize: Number(r.packSize),
    gstRate: Number(r.gstRate),
    price: money(r.price),
    ...mrpOffer(r), // mrp, saved, offPercent (daam MRP se kam ho tabhi)
    stock: qty(r.stock),
    expired: qty(r.expired),
    sellable: r.productStatus === "active" && r.variantStatus === "active" && r.shopAvailable,
  }));
};

/**
 * Bikri line ka hisaab (cart + order ek hi niyam):
 *   gross = daam x maatra; net = gross - discount
 *   GST daam mein shamil (taxInclusive): GST = net ka andar wala hissa, total = net
 *   GST upar se: GST = net x rate%, total = net + GST
 */
export const saleLine = ({ price, quantity, gstRate, taxInclusive, discount = 0 }) => {
  const gross = money(price * quantity);
  const net = money(gross - discount);
  const gst = taxInclusive ? money((net * gstRate) / (100 + gstRate)) : money((net * gstRate) / 100);
  return { gross, discount: money(discount), taxable: taxInclusive ? money(net - gst) : net, gst, total: taxInclusive ? net : money(net + gst) };
};

export const packName = (row) => row.variantName || `${row.packSize} ${row.unit}`;

/** Is pack par "minus stock" chalega? Expired maal pada ho to nahi */
export const negativeOk = (row, allowNegative) => Boolean(allowNegative) && !(row?.expired > 0);

/** Pack ki haalat: "ok" | "out_of_stock" | "unavailable" (maatra se pehle) */
export const packState = (row, allowNegative) => {
  if (!row?.sellable) return "unavailable";
  if (!negativeOk(row, allowNegative) && row.stock <= 0) return "out_of_stock";
  return "ok";
};

/** Ek pack kitna le sakte hain (stock + LIMITS.quantity) */
export const maxQuantityFor = (row, allowNegative) =>
  negativeOk(row, allowNegative) ? LIMITS.quantity : Math.max(0, Math.min(LIMITS.quantity, Math.floor(row.stock)));

// ---------- product card (catalog + wishlist) ----------
/**
 * Product ids -> cards (isi kram mein), customer ke cart/wishlist ke nishaan ke saath.
 * Card par sirf bikne wale packs; koi na bache to status "unavailable".
 */
export const productCards = async (shopId, userId, productIds) => {
  if (!productIds.length) return [];
  const [rows, allowNegative, cartRows, wishRows] = await Promise.all([
    loadVariantRows(shopId, { productIds }),
    allowsNegativeStock(shopId),
    userId ? CartItem.findAll({ where: { userId, shopId }, attributes: ["variantId", "quantity"] }) : [], // guest: cart browser mein
    userId ? WishlistItem.findAll({ where: { userId, shopId, productId: productIds }, attributes: ["productId"] }) : [],
  ]);
  const inCart = new Map(cartRows.map((c) => [c.variantId, c.quantity]));
  const wished = new Set(wishRows.map((w) => w.productId));

  const byProduct = new Map();
  for (const r of rows) {
    if (!byProduct.has(r.productId)) byProduct.set(r.productId, []);
    byProduct.get(r.productId).push(r);
  }

  return productIds
    .filter((id) => byProduct.has(id)) // doosri shop ka product nahi
    .map((id) => {
      const packs = byProduct.get(id);
      const first = packs[0];
      const carried = packs.some((r) => r.carried);
      const variants = packs
        .filter((r) => r.sellable)
        .map((r) => ({
          id: r.variantId,
          name: packName(r),
          packSize: r.packSize,
          price: r.price,
          mrp: r.mrp, // null = chhoot nahi
          saved: r.saved,
          offPercent: r.offPercent,
          stock: customerSees("stock_count", shopId) ? Math.max(0, r.stock) : null, // null = ginti nahi dikhani (state hi kaafi)
          state: packState(r, allowNegative),
          maxQuantity: maxQuantityFor(r, allowNegative),
          cartQuantity: inCart.get(r.variantId) || 0,
        }));
      const prices = variants.map((v) => v.price);
      const status = !variants.length ? "unavailable" : variants.some((v) => v.state === "ok") ? "ok" : "out_of_stock";
      return {
        id,
        name: first.productName,
        slug: first.slug,
        unit: first.unit,
        gstRate: first.gstRate,
        taxInclusive: first.taxInclusive,
        brand: first.brandId ? { id: first.brandId, name: first.brandName } : null,
        category: first.categoryId ? { id: first.categoryId, name: first.categoryName } : null,
        image: first.image,
        imageAlt: first.imageAlt || first.productName,
        status,
        priceRange: prices.length ? { min: Math.min(...prices), max: Math.max(...prices) } : null,
        inWishlist: wished.has(id),
        carried,
        variants,
      };
    });
};

// ---------- catalog (customer ke liye shop ka maal) ----------
const SELLABLE_PACK = `
  FROM product_variants v
  LEFT JOIN variant_shop_prices sp ON sp.variant_id = v.id AND sp.shop_id = :shopId AND p.shop_id IS NULL
  LEFT JOIN stock_items s ON s.variant_id = v.id AND s.shop_id = :shopId
  WHERE v.product_id = p.id AND v.status = 'active' AND COALESCE(sp.is_available, TRUE) AND ${CARRIED} AND ${PRICED}`;
const MIN_PRICE = `(SELECT MIN(COALESCE(sp.selling_price, v.selling_price)) ${SELLABLE_PACK})`;

const SOLD = `(SELECT COALESCE(SUM(oi.quantity), 0) FROM order_items oi JOIN orders o ON o.id = oi.order_id
  WHERE oi.product_id = p.id AND o.shop_id = :shopId AND o.status <> 'CANCELLED')`;

const ORDER = {
  popular: `${SOLD} DESC, p.name ASC`,
  name_asc: "p.name ASC",
  price_asc: `${MIN_PRICE} ASC NULLS LAST`,
  price_desc: `${MIN_PRICE} DESC NULLS LAST`,
  newest: "p.created_at DESC",
};

/** Khoj ka ek shabd: product, brand, category ya upar wali category ke naam mein */
const wordIn = (key) => `(p.name ILIKE :${key}
  OR EXISTS (SELECT 1 FROM brands sb WHERE sb.id = p.brand_id AND sb.name ILIKE :${key})
  OR EXISTS (SELECT 1 FROM categories sc LEFT JOIN categories sr ON sr.id = sc.parent_id WHERE sc.id = p.category_id AND (sc.name ILIKE :${key} OR sr.name ILIKE :${key})))`;

export const listCatalog = async (actor, { shopId: rawShopId, search, categoryIds = [], brandIds = [], sort, inStock, page, limit }) => {
  const shopId = await resolveShoppingShop(actor, rawShopId);
  const replacements = { shopId, limit, offset: (page - 1) * limit };
  const where = ["(p.shop_id IS NULL OR p.shop_id = :shopId)", "p.status = 'active'"];

  const stockRule = inStock && !(await allowsNegativeStock(shopId)) ? ` AND ${STOCK} > 0` : "";
  where.push(`EXISTS (SELECT 1 ${SELLABLE_PACK}${stockRule})`); // kam se kam ek bikne wala pack
  if (search) {
    replacements.search = `%${escapeLike(search)}%`;
    // Jaisa likha waisa (naam / SKU / barcode), ya samajhkar: Hindi, Hinglish, brand, category (searchTerms)
    const groups = await searchTermGroups(search);
    const understood = groups.map((words, i) => {
      words.forEach((w, j) => (replacements[`w${i}_${j}`] = `%${escapeLike(w)}%`));
      return `(${words.map((_, j) => wordIn(`w${i}_${j}`)).join(" OR ")})`;
    });
    where.push(`(p.name ILIKE :search OR EXISTS (SELECT 1 FROM product_variants x WHERE x.product_id = p.id AND (x.sku ILIKE :search OR x.barcode ILIKE :search))${understood.length ? ` OR (${understood.join(" AND ")})` : ""})`);
  }
  if (categoryIds.length) {
    const all = (await Promise.all(categoryIds.map((id) => descendantIds(id)))).flat(); // subcategories samet
    replacements.categoryIds = all.length ? [...new Set(all)] : [0];
    where.push("p.category_id IN (:categoryIds)");
  }
  if (brandIds.length) {
    replacements.brandIds = brandIds;
    where.push("p.brand_id IN (:brandIds)");
  }

  const whereSql = where.join(" AND ");
  const [rows, [{ total }]] = await Promise.all([
    sequelize.query(`SELECT p.id FROM products p WHERE ${whereSql} ORDER BY ${ORDER[sort]}, p.id DESC LIMIT :limit OFFSET :offset`, {
      replacements,
      type: QueryTypes.SELECT,
    }),
    sequelize.query(`SELECT COUNT(*)::int AS total FROM products p WHERE ${whereSql}`, { replacements, type: QueryTypes.SELECT }),
  ]);

  return {
    shopId,
    products: await productCards(shopId, actor.id, rows.map((r) => r.id)),
    pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) },
  };
};

/** Ek product (customer ka product page): card + vivaran + saari tasveerein. Shop mein na bike to 404 */
export const getCatalogProduct = async (actor, productId, { shopId: rawShopId }) => {
  const shopId = await resolveShoppingShop(actor, rawShopId);
  const product = await Product.findOne({
    where: { id: productId, status: "active" },
    attributes: ["id", "description", "shopId", "manufacturer", "specifications", "sourceUrl"],
    include: [{ model: ProductImage, as: "images", attributes: ["url", "sortOrder", "id", "altText", "license", "attribution", "source"] }],
  });
  const [card] = product && (product.shopId === null || product.shopId === shopId) ? await productCards(shopId, actor.id, [productId]) : [];
  if (!card || !card.carried) throw new AppError("Product not found", 404, { code: "PRODUCT_NOT_FOUND" }); // shop ne nahi joda
  const sorted = product.images.slice().sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
  return {
    shopId,
    product: {
      ...card,
      description: product.description || null,
      manufacturer: product.manufacturer || null,
      specifications: Array.isArray(product.specifications) ? product.specifications : [],
      sourceUrl: product.sourceUrl || null,
      images: sorted.map((i) => i.url),
      imageDetails: sorted.map((i) => ({ url: i.url, altText: i.altText || null, license: i.license || null, attribution: i.attribution || null, source: i.source || null })),
    },
  };
};

// ---------- storefront (home page): shop ki jaankari + categories + do product sections ----------
// Section 1: khad + fasal suraksha (fertilizers / pesticides ki shreni), section 2: baaki (beej, growth, upkaran).
// Kram: zyada bika (is shop ke order, cancel chhod kar) -> stock mein -> naya. Sirf bikne wale (daam + GST + shop mein).
const FIRST_SECTION_ROOTS = ["fertilizers", "pesticides"];

export const storefront = async (actor, { shopId: rawShopId }) => {
  const shopId = await resolveShoppingShop(actor, rawShopId);
  const shop = await Shop.findByPk(shopId, { attributes: ["id", "name", "ownerName", "phone", "email", "address", "city", "state", "pincode", "logoUrl"] });
  const categories = await sequelize.query(
    `SELECT id, name, slug, parent_id AS "parentId", description FROM categories
     WHERE status = 'active' AND (shop_id IS NULL OR shop_id = :shopId) ORDER BY sort_order, name`,
    { replacements: { shopId }, type: QueryTypes.SELECT }
  );
  const products = await sequelize.query(
    `SELECT p.id, p.category_id AS "categoryId", p.brand_id AS "brandId", b.name AS "brandName",
            COALESCE((SELECT SUM(oi.quantity) FROM order_items oi JOIN orders o ON o.id = oi.order_id
                      WHERE oi.product_id = p.id AND o.shop_id = :shopId AND o.status <> 'CANCELLED'), 0)::float AS sold,
            EXISTS (SELECT 1 ${SELLABLE_PACK} AND ${STOCK} > 0) AS "inStock"
     FROM products p LEFT JOIN brands b ON b.id = p.brand_id
     WHERE (p.shop_id IS NULL OR p.shop_id = :shopId) AND p.status = 'active' AND EXISTS (SELECT 1 ${SELLABLE_PACK})
     ORDER BY sold DESC, "inStock" DESC, p.created_at DESC, p.id DESC`,
    { replacements: { shopId }, type: QueryTypes.SELECT }
  );

  // Har category ki jad (top level) - subcategory ka product jad mein gina jaata hai
  const byId = new Map(categories.map((c) => [c.id, c]));
  const rootOf = (id) => {
    let c = byId.get(id);
    for (let i = 0; c?.parentId && byId.has(c.parentId) && i < 5; i += 1) c = byId.get(c.parentId);
    return c || null;
  };
  // Har category ki ginti: apne + subcategories ke bikne wale products
  const counts = new Map();
  for (const p of products) {
    for (let c = byId.get(p.categoryId), i = 0; c && i < 5; c = byId.get(c.parentId), i += 1) counts.set(c.id, (counts.get(c.id) || 0) + 1);
  }
  // Tiles: saari shreniyan kram se (Fertilizers, Seeds, Pesticides, Insecticides...) - sirf jinme maal hai
  const tiles = categories
    .map((c) => ({ id: c.id, name: c.name, slug: c.slug, description: c.description, parentId: c.parentId, productCount: counts.get(c.id) || 0 }))
    .filter((c) => c.productCount > 0);

  /** Bikri barabar ho to shreni-wise baari-baari (ek hi tarah ka maal na bhare) */
  const mix = (list, n) => {
    const sold = list.filter((p) => p.sold > 0);
    const groups = new Map();
    for (const p of list.filter((x) => x.sold <= 0)) {
      const key = p.categoryId;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(p);
    }
    const queues = [...groups.values()].map((g) => g.sort((a, b) => Number(b.inStock) - Number(a.inStock) || a.id - b.id));
    const out = [...sold];
    while (out.length < n && queues.some((q) => q.length)) for (const q of queues) if (q.length && out.length < n) out.push(q.shift());
    return out.slice(0, n);
  };
  const firstRootIds = new Set(categories.filter((c) => FIRST_SECTION_ROOTS.includes(c.slug)).map((c) => c.id));
  const first = mix(products.filter((p) => firstRootIds.has(rootOf(p.categoryId)?.id)), 8);
  const rest = mix(products.filter((p) => !first.includes(p)), 8);
  const [featured, seasonal] = await Promise.all([productCards(shopId, actor.id, first.map((p) => p.id)), productCards(shopId, actor.id, rest.map((p) => p.id))]);

  return {
    shopId,
    shop: shop ? { ...shop.toJSON(), ...(customerSees("shop_contact", shopId) ? {} : { phone: null, email: null }) } : null,
    hidden: Object.keys(CUSTOMER_FEATURES).filter((key) => !customerSees(key, shopId)), // home ke kaunse hisse nahi dikhane
    categories: tiles,
    // Filters ke liye: brand + kitne bikne wale products
    brands: [...products.reduce((m, p) => (p.brandId ? m.set(p.brandId, { id: p.brandId, name: p.brandName, productCount: (m.get(p.brandId)?.productCount || 0) + 1 }) : m), new Map()).values()].sort((a, b) => a.name.localeCompare(b.name)),
    featured,
    seasonal,
    totals: { products: products.length, inStock: products.filter((p) => p.inStock).length },
  };
};
