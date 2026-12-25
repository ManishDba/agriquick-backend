import { Op } from "sequelize";
import sequelize from "../../../config/db.js";
import { Product, ProductVariant, VariantShopPrice, ProductImage } from "../models/index.js";
import { Shop } from "../../shops/index.js";
import { Category, descendantIds } from "../../categories/index.js";
import { Brand } from "../../brands/index.js";
import { Supplier } from "../../suppliers/index.js";
import { isPlatform, canSeeShared, canEditShared, sharedVisibleWhere } from "../../authentication/index.js";
import { saveImage, removeFile } from "../../../core/storage.js";
import { slugify } from "../../../core/slug.js";
import AppError from "../../../core/AppError.js";
import { isAboveMrp, mrpOffer } from "../../../core/pricing.js";
import { LIMITS, GENERATED_IMAGE_LICENSES, isGeneratedImage } from "../config/product.options.js";

// Kaun kya (categories/brands jaisa global + shop):
//   platform (SUPER_ADMIN) -> sab; banate waqt shopId na de to global catalog
//   shop (SHOP_ADMIN)      -> global + apne dekhe; apne badle; global ke variants ka APNA daam rakhe
// SKU/barcode dohraav: global -> kisi bhi product jaisa nahi; shop -> global + usi shop jaisa nahi.

const money = (v) => (v === null || v === undefined ? null : Math.round(Number(v) * 100) / 100);
const escapeLike = (text) => text.replace(/[%_\\]/g, "\\$&");
const notFound = () => new AppError("Product not found", 404, { code: "PRODUCT_NOT_FOUND" });

/** Galti ek field (jaise variants.1.sku) par: form usi row mein dikhaye */
const fieldError = (status, code, path, params) => {
  const err = new AppError(code, status, { code, params });
  err.details = { [path]: code };
  return err;
};

/** Actor kis shop ke daam dekhe (platform: koi nahi, catalog daam) */
const priceShopId = (actor) => (isPlatform(actor) ? null : Number(actor.shopId));

// ---------- bahar bhejne layak ----------
const packLabel = (packSize, unit) => `${Number(packSize)} ${unit}`;

const serializeVariant = (v, product, shopId) => {
  const own = shopId && product.shopId === null ? v.shopPrices?.find((p) => p.shopId === shopId) : null;
  const base = { purchasePrice: v.purchasePrice == null ? null : money(v.purchasePrice), sellingPrice: v.sellingPrice == null ? null : money(v.sellingPrice), mrp: v.mrp == null ? null : money(v.mrp) };
  const sellingPrice = own?.sellingPrice != null ? money(own.sellingPrice) : base.sellingPrice;
  const mrp = own?.mrp != null ? money(own.mrp) : base.mrp;
  return {
    id: v.id,
    name: v.name || packLabel(v.packSize, product.unit),
    customName: v.name,
    packSize: Number(v.packSize),
    sku: v.sku,
    barcode: v.barcode,
    status: v.status,
    // Actor ko lagne wala daam (shop ka apna ho to wahi)
    purchasePrice: own?.purchasePrice != null ? money(own.purchasePrice) : base.purchasePrice,
    sellingPrice,
    mrp,
    offPercent: mrpOffer({ mrp, price: sellingPrice, gstRate: product.gstRate, taxInclusive: product.taxInclusive }).offPercent,
    available: own ? own.isAvailable : true,
    priceSet: (own?.sellingPrice ?? v.sellingPrice) != null, // daam tay nahi -> bikta nahi
    catalogPrice: base, // global catalog ka daam
    hasShopPrice: Boolean(own),
  };
};

const serialize = (actor, p) => {
  const shopId = priceShopId(actor);
  const variants = (p.variants || []).sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id).map((v) => serializeVariant(v, p, shopId));
  const live = variants.filter((v) => v.status === "active" && v.available && v.sellingPrice != null).map((v) => v.sellingPrice);
  const editable = canEditShared(actor, p);
  return {
    id: p.id,
    name: p.name,
    slug: p.slug,
    description: p.description,
    shopId: p.shopId,
    shop: p.shop ? { id: p.shop.id, name: p.shop.name } : null,
    isGlobal: p.shopId === null,
    category: p.category ? { id: p.category.id, name: p.category.name } : null,
    brand: p.brand ? { id: p.brand.id, name: p.brand.name } : null,
    supplier: p.supplier ? { id: p.supplier.id, name: p.supplier.name } : null,
    unit: p.unit,
    gstRate: p.gstRate == null ? null : Number(p.gstRate),
    manufacturer: p.manufacturer || null,
    specifications: Array.isArray(p.specifications) ? p.specifications : [],
    sourceUrl: p.sourceUrl || null,
    catalogKey: p.catalogKey || null,
    taxInclusive: p.taxInclusive,
    status: p.status,
    images: (p.images || []).sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id).map((i) => ({ id: i.id, url: i.url, altText: i.altText || null, source: i.source || null, license: i.license || null, attribution: i.attribution || null, generated: isGeneratedImage(i.license) })),
    variants,
    priceRange: live.length ? { min: Math.min(...live), max: Math.max(...live) } : null,
    canEdit: editable,
    // Shop admin global product ke variants ka apna daam rakh sakta hai
    canSetShopPrice: !isPlatform(actor) && p.shopId === null,
    // Shop admin: global product meri shop mein hai? (apna daam rakha ya stock hai)
    inShop: isPlatform(actor) ? null : p.shopId !== null || variants.some((v) => v.hasShopPrice) || Boolean(p.get?.("stockedHere")),
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
};

const fullInclude = (shopId) => [
  { model: Shop, as: "shop", attributes: ["id", "name"] },
  { model: Category, as: "category", attributes: ["id", "name"] },
  { model: Brand, as: "brand", attributes: ["id", "name"] },
  { model: Supplier, as: "supplier", attributes: ["id", "name"] },
  { model: ProductImage, as: "images", attributes: ["id", "url", "sortOrder", "altText", "source", "license", "attribution"] },
  {
    model: ProductVariant,
    as: "variants",
    include: [{ model: VariantShopPrice, as: "shopPrices", required: false, where: { shopId: shopId ?? -1 } }],
  },
];

/** Shop ke paas is product ka stock hai? (global product shop mein "maujood" maana jaata hai) */
const stockedHere = (shopId) =>
  shopId ? [[sequelize.literal(`EXISTS (SELECT 1 FROM stock_items si WHERE si.product_id = "Product"."id" AND si.shop_id = ${Number(shopId)})`), "stockedHere"]] : [];

const loadFull = (actor, ids, transaction) =>
  Product.findAll({ where: { id: ids }, attributes: { include: stockedHere(priceShopId(actor)) }, include: fullInclude(priceShopId(actor)), transaction });

/** Shop ke apne product par har pack ka daam zaroori (global catalog mein khaali chalta hai) */
const requireShopPrices = (variants, shopId) => {
  if (shopId === null) return;
  variants.forEach((v, i) => {
    if (v.sellingPrice == null) throw fieldError(400, "SELLING_PRICE_INVALID", `variants.${i}.sellingPrice`);
  });
};

/** Bikri daam (GST samet) MRP se upar nahi ho sakta. variants: { sellingPrice, mrp } */
const requireWithinMrp = (variants, { gstRate, taxInclusive }) =>
  variants.forEach((v, i) => {
    if (isAboveMrp({ mrp: v.mrp, price: v.sellingPrice, gstRate, taxInclusive })) throw fieldError(400, "SELLING_ABOVE_MRP", `variants.${i}.sellingPrice`);
  });

const findVisible = async (actor, id, transaction) => {
  const product = await Product.findByPk(id, { transaction });
  if (!product || !canSeeShared(actor, product)) throw notFound();
  return product;
};

const findEditable = async (actor, id, transaction) => {
  const product = await findVisible(actor, id, transaction);
  if (!canEditShared(actor, product)) {
    throw new AppError("Global products can only be changed by platform admins", 403, { code: "PRODUCT_READ_ONLY" });
  }
  return product;
};

// ---------- niyam: category / brand / supplier ----------
/** Global product ko global category/brand; shop product ko global ya usi shop ki */
const checkRefs = async ({ categoryId, brandId, supplierId }, targetShopId, transaction) => {
  const fits = (row) => row && (row.shopId === null || row.shopId === targetShopId);
  if (categoryId !== undefined) {
    const category = await Category.findByPk(categoryId, { attributes: ["id", "shopId"], transaction });
    if (!fits(category)) throw fieldError(400, "CATEGORY_INVALID", "categoryId");
  }
  if (brandId) {
    const brand = await Brand.findByPk(brandId, { attributes: ["id", "shopId"], transaction });
    if (!fits(brand)) throw fieldError(400, "BRAND_INVALID", "brandId");
  }
  if (supplierId) {
    // Supplier shop ka hota hai: global product ke saath nahi
    if (targetShopId === null) throw fieldError(400, "SUPPLIER_NOT_ALLOWED", "supplierId");
    const supplier = await Supplier.findByPk(supplierId, { attributes: ["id", "shopId", "status"], transaction });
    if (!supplier || supplier.shopId !== targetShopId) throw fieldError(400, "SUPPLIER_INVALID", "supplierId");
    if (supplier.status !== "active") throw fieldError(400, "SUPPLIER_INACTIVE", "supplierId");
  }
};

// ---------- niyam: SKU / barcode ----------
const scopeWhere = (shopId) => (shopId === null ? {} : { [Op.or]: [{ shopId: null }, { shopId }] });

const skuExists = async (sku, shopId, productId, transaction) =>
  Boolean(
    await ProductVariant.findOne({
      where: { sku, ...scopeWhere(shopId), ...(productId ? { productId: { [Op.ne]: productId } } : {}) },
      attributes: ["id"],
      transaction,
    })
  );

/** SKU khaali ho to naam + pack se: "UREA-45KG" (pehle se ho to -2, -3...) */
const autoSku = async (name, variant, unit, shopId, productId, taken, transaction) => {
  const base = `${slugify(name, "item").replace(/-/g, "").slice(0, 12).toUpperCase()}-${Number(variant.packSize)}${unit.toUpperCase()}`
    .replace(/[^A-Z0-9.-]/g, "")
    .slice(0, 44);
  for (let n = 1; ; n += 1) {
    const sku = n === 1 ? base : `${base}-${n}`;
    if (!taken.has(sku) && !(await skuExists(sku, shopId, productId, transaction))) return sku;
  }
};

/**
 * Barcode is shop ke liye akela ho: global catalog + shop ke apne product + shop ke jode hue barcode.
 * Ek saath do log wahi barcode daalein: us barcode par transaction LOCK (doosra pehle ka nateeja dekhta hai).
 */
const barcodeTaken = async (barcode, { shopId, productId = null, variantId = null }, transaction) => {
  await sequelize.query("SELECT pg_advisory_xact_lock(hashtext(:key))", { replacements: { key: `barcode:${barcode}` }, transaction });
  const clash = await ProductVariant.findOne({
    where: { barcode, ...scopeWhere(shopId), ...(productId ? { productId: { [Op.ne]: productId } } : {}), ...(variantId ? { id: { [Op.ne]: variantId } } : {}) },
    attributes: ["id"],
    transaction,
  });
  if (clash) return true;
  const linked = await VariantShopPrice.findOne({
    where: { barcode, ...(shopId === null ? {} : { shopId }), ...(variantId ? { variantId: { [Op.ne]: variantId } } : {}) },
    include: [{ model: ProductVariant, as: "variant", attributes: ["productId"], required: true, ...(productId ? { where: { productId: { [Op.ne]: productId } } } : {}) }],
    transaction,
  });
  return Boolean(linked);
};

/**
 * Counter (POS): scan hua anjaana barcode is shop ke ek pack se jodo.
 * Shop ka apna product -> product par; global product -> sirf is shop ke liye (catalog nahi badalta).
 */
export const linkBarcode = async (shopId, variantId, barcode) =>
  sequelize.transaction(async (transaction) => {
    const variant = await ProductVariant.findByPk(variantId, { include: [{ model: Product, as: "product", attributes: ["id", "shopId"] }], transaction });
    if (!variant || (variant.product.shopId !== null && variant.product.shopId !== shopId)) throw new AppError("Product pack not found", 404, { code: "VARIANT_NOT_FOUND" });
    if (await barcodeTaken(barcode, { shopId, variantId }, transaction)) throw fieldError(409, "BARCODE_TAKEN", "barcode");
    if (variant.product.shopId !== null) await variant.update({ barcode }, { transaction });
    else {
      const [row] = await VariantShopPrice.findOrCreate({ where: { variantId, shopId }, defaults: { variantId, shopId }, transaction });
      await row.update({ barcode }, { transaction });
    }
  });

/** Har variant ka SKU (khaali ho to bana do) aur barcode is shop scope mein akela ho */
const prepareVariants = async (variants, { name, unit, shopId, productId }, transaction) => {
  const taken = new Set(variants.map((v) => v.sku).filter(Boolean));
  for (const [i, v] of variants.entries()) {
    if (!v.sku) {
      v.sku = await autoSku(name, v, unit, shopId, productId, taken, transaction);
      taken.add(v.sku);
    } else if (await skuExists(v.sku, shopId, productId, transaction)) {
      throw fieldError(409, "SKU_TAKEN", `variants.${i}.sku`);
    }
    if (v.barcode) {
      if (await barcodeTaken(v.barcode, { shopId, productId }, transaction)) throw fieldError(409, "BARCODE_TAKEN", `variants.${i}.barcode`);
    }
  }
  return variants;
};

const variantRow = (v, i, product) => ({
  productId: product.id,
  shopId: product.shopId,
  name: v.name,
  packSize: v.packSize,
  sku: v.sku,
  barcode: v.barcode,
  purchasePrice: v.purchasePrice,
  sellingPrice: v.sellingPrice,
  ...(v.mrp === undefined ? {} : { mrp: v.mrp }), // nahi bheja: purana rahe
  status: v.status,
  sortOrder: i,
});

const uniqueProductSlug = async (name, shopId, transaction) => {
  const base = slugify(name, "product").slice(0, 200);
  for (let n = 1; ; n += 1) {
    const slug = n === 1 ? base : `${base}-${n}`;
    if (!(await Product.findOne({ where: { slug, shopId }, attributes: ["id"], transaction }))) return slug;
  }
};

// ---------- APIs ----------
export const getProduct = async (actor, id) => {
  await findVisible(actor, id);
  const [product] = await loadFull(actor, [id]);
  return serialize(actor, product);
};

export const createProduct = async (actor, data) => {
  let shopId = Number(actor.shopId) || null;
  if (isPlatform(actor)) {
    shopId = data.shopId ?? null;
    if (shopId && !(await Shop.findByPk(shopId))) throw fieldError(400, "SHOP_NOT_FOUND", "shopId");
  }

  const id = await sequelize.transaction(async (transaction) => {
    await checkRefs(data, shopId, transaction);
    requireShopPrices(data.variants, shopId);
    requireWithinMrp(data.variants, data);
    const variants = await prepareVariants(data.variants, { name: data.name, unit: data.unit, shopId }, transaction);
    const product = await Product.create(
      {
        shopId,
        name: data.name,
        slug: await uniqueProductSlug(data.name, shopId, transaction),
        description: data.description,
        categoryId: data.categoryId,
        brandId: data.brandId,
        supplierId: data.supplierId,
        unit: data.unit,
        gstRate: data.gstRate,
        taxInclusive: data.taxInclusive,
        status: data.status,
        manufacturer: data.manufacturer ?? null,
        specifications: data.specifications ?? [],
        sourceUrl: data.sourceUrl ?? null,
        createdBy: actor.id,
      },
      { transaction }
    );
    await ProductVariant.bulkCreate(variants.map((v, i) => variantRow(v, i, product)), { transaction });
    return product.id;
  });
  return getProduct(actor, id);
};

/**
 * Product badlo. variants bheje to poori list maani jaati hai:
 *   id wale -> badlo; bina id -> naya; list mein nahi -> hata do
 */
export const updateProduct = async (actor, id, changes) => {
  await sequelize.transaction(async (transaction) => {
    const product = await findEditable(actor, id, transaction);
    const { variants, ...fields } = changes;
    await checkRefs(fields, product.shopId, transaction);

    if (fields.name && fields.name !== product.name) fields.slug = await uniqueProductSlug(fields.name, product.shopId, transaction);
    await product.update(fields, { transaction });

    if (variants) {
      const existing = await ProductVariant.findAll({ where: { productId: product.id }, transaction });
      const byId = new Map(existing.map((v) => [v.id, v]));
      variants.forEach((v, i) => {
        if (v.id && !byId.has(v.id)) throw fieldError(400, "VARIANT_NOT_FOUND", `variants.${i}.id`);
      });
      requireShopPrices(variants, product.shopId);
      requireWithinMrp(variants.map((v) => ({ ...v, mrp: v.mrp === undefined ? byId.get(v.id)?.mrp : v.mrp })), product);
      await prepareVariants(variants, { name: product.name, unit: product.unit, shopId: product.shopId, productId: product.id }, transaction);

      const keep = new Set(variants.filter((v) => v.id).map((v) => v.id));
      await ProductVariant.destroy({ where: { productId: product.id, id: { [Op.notIn]: [...keep, 0] } }, transaction });
      for (const [i, v] of variants.entries()) {
        const row = variantRow(v, i, product);
        if (v.id) await byId.get(v.id).update(row, { transaction });
        else await ProductVariant.create(row, { transaction });
      }
    }
  });
  return getProduct(actor, id);
};

/** Delete nahi: band karo (orders/stock ka hisaab bacha rahe) */
export const setProductStatus = async (actor, id, status) => {
  const product = await findEditable(actor, id);
  await product.update({ status });
  return getProduct(actor, id);
};

/** Shop admin: global product ke ek variant ka apni shop ka daam / milta hai ya nahi */
export const setShopPrice = async (actor, productId, variantId, { purchasePrice, sellingPrice, mrp, isAvailable }) => {
  if (isPlatform(actor)) throw new AppError("Shop prices are set by shop admins", 403, { code: "SHOP_PRICE_SHOP_ONLY" });
  const product = await findVisible(actor, productId);
  if (product.shopId !== null) {
    throw new AppError("Change your own product's price in the product form", 400, { code: "SHOP_PRICE_GLOBAL_ONLY" });
  }
  const variant = await ProductVariant.findOne({ where: { id: variantId, productId: product.id } });
  if (!variant) throw new AppError("Variant not found", 404, { code: "VARIANT_NOT_FOUND" });

  const shopId = Number(actor.shopId);
  const old = await VariantShopPrice.findOne({ where: { variantId: variant.id, shopId }, attributes: ["mrp"] });
  // Jo daam sach mein lagega (apna, warna catalog) usi par jaanch
  const effective = { price: sellingPrice ?? variant.sellingPrice, mrp: (mrp === undefined ? old?.mrp : mrp) ?? variant.mrp, gstRate: product.gstRate, taxInclusive: product.taxInclusive };
  if (isAboveMrp(effective)) throw fieldError(400, "SELLING_ABOVE_MRP", "sellingPrice");
  const [row] = await VariantShopPrice.findOrCreate({ where: { variantId: variant.id, shopId }, defaults: { variantId: variant.id, shopId } });
  await row.update({ purchasePrice, sellingPrice, isAvailable, ...(mrp === undefined ? {} : { mrp }) });
  return getProduct(actor, product.id);
};

/** Apna daam hatao -> wapas catalog daam */
export const clearShopPrice = async (actor, productId, variantId) => {
  if (isPlatform(actor)) throw new AppError("Shop prices are set by shop admins", 403, { code: "SHOP_PRICE_SHOP_ONLY" });
  const product = await findVisible(actor, productId);
  const variant = await ProductVariant.findOne({ where: { id: variantId, productId: product.id }, attributes: ["id"] });
  if (!variant) throw new AppError("Variant not found", 404, { code: "VARIANT_NOT_FOUND" });
  await VariantShopPrice.destroy({ where: { variantId: variant.id, shopId: Number(actor.shopId) } });
  return getProduct(actor, product.id);
};

// ---------- images ----------
// Upload karne wale ne license nahi likha: kisne daali, wahi likho (zimmedari uploader ki)
const uploadedLicense = (actor) => (isPlatform(actor) ? "Uploaded by platform admin" : "Uploaded by shop");

export const addImage = async (actor, id, image, meta = {}) => {
  const product = await findEditable(actor, id);
  const count = await ProductImage.count({ where: { productId: product.id } });
  if (count >= LIMITS.images) {
    throw new AppError("Image limit reached", 400, { code: "IMAGE_LIMIT", params: { max: LIMITS.images } });
  }
  const { url, key } = await saveImage(image, "products");
  await ProductImage.create({
    productId: product.id,
    url,
    imageKey: key,
    sortOrder: count,
    altText: meta.altText || product.name,
    source: meta.source || null,
    license: meta.license || uploadedLicense(actor),
  });
  return getProduct(actor, id);
};

/** Tasveer ki jaankari badlo (alt text / source / license) */
export const updateImageMeta = async (actor, id, imageId, meta) => {
  const product = await findEditable(actor, id);
  const image = await ProductImage.findOne({ where: { id: imageId, productId: product.id } });
  if (!image) throw new AppError("Image not found", 404, { code: "IMAGE_NOT_FOUND" });
  const next = { ...meta };
  if ("altText" in next && !next.altText) next.altText = product.name;
  if ("license" in next && !next.license) next.license = uploadedLicense(actor);
  await image.update(next);
  return getProduct(actor, id);
};

export const removeImage = async (actor, id, imageId) => {
  const product = await findEditable(actor, id);
  const image = await ProductImage.findOne({ where: { id: imageId, productId: product.id } });
  if (!image) throw new AppError("Image not found", 404, { code: "IMAGE_NOT_FOUND" });
  await image.destroy();
  await removeFile(image.imageKey);
  return getProduct(actor, id);
};

/** Is image ko mukhya (pehli) banao */
export const makePrimaryImage = async (actor, id, imageId) => {
  const product = await findEditable(actor, id);
  const images = await ProductImage.findAll({ where: { productId: product.id }, order: [["sortOrder", "ASC"], ["id", "ASC"]] });
  const target = images.find((i) => i.id === imageId);
  if (!target) throw new AppError("Image not found", 404, { code: "IMAGE_NOT_FOUND" });
  const ordered = [target, ...images.filter((i) => i.id !== imageId)];
  await sequelize.transaction(async (transaction) => {
    for (const [i, img] of ordered.entries()) await img.update({ sortOrder: i }, { transaction });
  });
  return getProduct(actor, id);
};

// ---------- list: khoj, filters, sorting, pagination ----------
const minPriceSql = (shopId) =>
  `(SELECT MIN(COALESCE(sp.selling_price, v.selling_price)) FROM product_variants v
     LEFT JOIN variant_shop_prices sp ON sp.variant_id = v.id AND sp.shop_id = ${shopId ? Number(shopId) : -1}
     WHERE v.product_id = "Product"."id" AND v.status = 'active')`;

const ORDER = {
  name_asc: () => [["name", "ASC"]],
  name_desc: () => [["name", "DESC"]],
  newest: () => [["createdAt", "DESC"]],
  oldest: () => [["createdAt", "ASC"]],
  price_asc: (shopId) => [[sequelize.literal(`${minPriceSql(shopId)}`), "ASC NULLS LAST"]],
  price_desc: (shopId) => [[sequelize.literal(`${minPriceSql(shopId)}`), "DESC NULLS LAST"]],
};

export const listProducts = async (actor, { search, status, scope, categoryId, brandId, supplierId, shopId, photo, sort, page = 1, limit = 20 }) => {
  const where = { [Op.and]: [sharedVisibleWhere(actor, Op)] };
  if (scope === "global") where.shopId = null;
  // Shop admin: "meri shop ka maal" = apne product + wo global jinka apna daam rakha ya stock hai
  if (scope === "mine" && !isPlatform(actor)) {
    const sid = Number(actor.shopId);
    where[Op.and].push({
      [Op.or]: [
        { shopId: sid },
        { id: { [Op.in]: sequelize.literal(`(SELECT v.product_id FROM product_variants v WHERE v.id IN (SELECT variant_id FROM variant_shop_prices WHERE shop_id = ${sid}) UNION SELECT product_id FROM stock_items WHERE shop_id = ${sid})`) } },
      ],
    });
  }
  if (scope === "shop") where.shopId = isPlatform(actor) ? (shopId ?? { [Op.ne]: null }) : actor.shopId;
  else if (shopId && isPlatform(actor)) where[Op.and].push({ [Op.or]: [{ shopId: null }, { shopId }] });
  if (status) where.status = status;
  if (categoryId) where.categoryId = await descendantIds(categoryId); // subcategories samet
  if (brandId) where.brandId = brandId;
  if (supplierId) where.supplierId = supplierId;
  if (photo) {
    // Asli photo = koi bhi tasveer jo AgriQuick ki banayi (illustration/placeholder) nahi
    const generated = Object.values(GENERATED_IMAGE_LICENSES).map((l) => sequelize.escape(l)).join(", ");
    const withPhoto = sequelize.literal(`(SELECT product_id FROM product_images WHERE license IS NULL OR license NOT IN (${generated}))`);
    where[Op.and].push({ id: { [photo === "has" ? Op.in : Op.notIn]: withPhoto } });
  }
  if (search) {
    const like = `%${escapeLike(search)}%`;
    where[Op.and].push({
      [Op.or]: [
        { name: { [Op.iLike]: like } },
        { id: { [Op.in]: sequelize.literal(`(SELECT product_id FROM product_variants WHERE sku ILIKE ${sequelize.escape(like)} OR barcode ILIKE ${sequelize.escape(like)})`) } },
      ],
    });
  }

  // Pehle sirf ids (count + sort + page), phir unki poori jaankari
  const { rows, count } = await Product.findAndCountAll({
    where,
    attributes: ["id"],
    order: [...ORDER[sort](priceShopId(actor)), ["id", "DESC"]],
    limit,
    offset: (page - 1) * limit,
  });
  const ids = rows.map((r) => r.id);
  const full = ids.length ? await loadFull(actor, ids) : [];
  const byId = new Map(full.map((p) => [p.id, p]));

  return {
    products: ids.map((pid) => serialize(actor, byId.get(pid))),
    pagination: { page, limit, total: count, pages: Math.max(1, Math.ceil(count / limit)) },
  };
};
