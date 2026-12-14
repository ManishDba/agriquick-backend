import { QueryTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import { Shop } from "../../shops/index.js";
import { Product, ProductImage } from "../../products/index.js";
import { InventorySetting } from "../../inventory/index.js";
import { descendantIds } from "../../categories/index.js";
import AppError from "../../../core/AppError.js";
import { CartItem, WishlistItem } from "../models/index.js";
import { LIMITS } from "../config/cart.options.js";

// Customer ki taraf se shop ka maal: ek hi jagah se daam + stock + bikta hai ya nahi.
// Cart, wishlist aur catalog teeno isi se (niyam ek jagah):
//   daam      = shop ka apna (global product par VariantShopPrice) warna catalog daam (products module jaisa)
//   stock     = quantity - reserved (inventory module jaisa); shop "minus stock" chalu rakhe to stock rok nahi
//   bikta hai = product + pack chalu, aur shop ne "hamari shop mein nahi" (isAvailable false) na kiya ho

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
  return shop.id;
};

/** Khareedne layak (chalu) shops: customer shop chunne ke liye */
export const listShoppingShops = async () => {
  const shops = await Shop.findAll({
    where: { status: "active" },
    attributes: ["id", "name", "city", "state", "logoUrl"],
    order: [["name", "ASC"]],
  });
  return shops.map((s) => ({ id: s.id, name: s.name, city: s.city, state: s.state, logoUrl: s.logoUrl }));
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
         COALESCE(sp.selling_price, v.selling_price) AS price,
         COALESCE(sp.is_available, TRUE) AS "shopAvailable",
         COALESCE(s.quantity, 0) - COALESCE(s.reserved, 0) AS stock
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
    stock: qty(r.stock),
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

/** Pack ki haalat: "ok" | "out_of_stock" | "unavailable" (maatra se pehle) */
export const packState = (row, allowNegative) => {
  if (!row?.sellable) return "unavailable";
  if (!allowNegative && row.stock <= 0) return "out_of_stock";
  return "ok";
};

/** Ek pack kitna le sakte hain (stock + LIMITS.quantity) */
export const maxQuantityFor = (row, allowNegative) =>
  allowNegative ? LIMITS.quantity : Math.max(0, Math.min(LIMITS.quantity, Math.floor(row.stock)));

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
    CartItem.findAll({ where: { userId, shopId }, attributes: ["variantId", "quantity"] }),
    WishlistItem.findAll({ where: { userId, shopId, productId: productIds }, attributes: ["productId"] }),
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
      const variants = packs
        .filter((r) => r.sellable)
        .map((r) => ({
          id: r.variantId,
          name: packName(r),
          packSize: r.packSize,
          price: r.price,
          stock: Math.max(0, r.stock),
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
        status,
        priceRange: prices.length ? { min: Math.min(...prices), max: Math.max(...prices) } : null,
        inWishlist: wished.has(id),
        variants,
      };
    });
};

// ---------- catalog (customer ke liye shop ka maal) ----------
const SELLABLE_PACK = `
  FROM product_variants v
  LEFT JOIN variant_shop_prices sp ON sp.variant_id = v.id AND sp.shop_id = :shopId AND p.shop_id IS NULL
  LEFT JOIN stock_items s ON s.variant_id = v.id AND s.shop_id = :shopId
  WHERE v.product_id = p.id AND v.status = 'active' AND COALESCE(sp.is_available, TRUE)`;
const MIN_PRICE = `(SELECT MIN(COALESCE(sp.selling_price, v.selling_price)) ${SELLABLE_PACK})`;

const ORDER = {
  name_asc: "p.name ASC",
  price_asc: `${MIN_PRICE} ASC NULLS LAST`,
  price_desc: `${MIN_PRICE} DESC NULLS LAST`,
  newest: "p.created_at DESC",
};

export const listCatalog = async (actor, { shopId: rawShopId, search, categoryId, brandId, sort, inStock, page, limit }) => {
  const shopId = await resolveShoppingShop(actor, rawShopId);
  const replacements = { shopId, limit, offset: (page - 1) * limit };
  const where = ["(p.shop_id IS NULL OR p.shop_id = :shopId)", "p.status = 'active'"];

  const stockRule = inStock && !(await allowsNegativeStock(shopId)) ? " AND COALESCE(s.quantity, 0) - COALESCE(s.reserved, 0) > 0" : "";
  where.push(`EXISTS (SELECT 1 ${SELLABLE_PACK}${stockRule})`); // kam se kam ek bikne wala pack
  if (search) {
    replacements.search = `%${escapeLike(search)}%`;
    where.push(`(p.name ILIKE :search OR EXISTS (SELECT 1 FROM product_variants x WHERE x.product_id = p.id AND (x.sku ILIKE :search OR x.barcode ILIKE :search)))`);
  }
  if (categoryId) {
    replacements.categoryIds = await descendantIds(categoryId); // subcategories samet
    if (!replacements.categoryIds.length) replacements.categoryIds = [0];
    where.push("p.category_id IN (:categoryIds)");
  }
  if (brandId) {
    replacements.brandId = brandId;
    where.push("p.brand_id = :brandId");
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
  const product = await Product.findOne({ where: { id: productId, status: "active" }, attributes: ["id", "description", "shopId"], include: [{ model: ProductImage, as: "images", attributes: ["url", "sortOrder", "id"] }] });
  const [card] = product && (product.shopId === null || product.shopId === shopId) ? await productCards(shopId, actor.id, [productId]) : [];
  if (!card) throw new AppError("Product not found", 404, { code: "PRODUCT_NOT_FOUND" });
  const images = product.images.slice().sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id).map((i) => i.url);
  return { shopId, product: { ...card, description: product.description || null, images } };
};
