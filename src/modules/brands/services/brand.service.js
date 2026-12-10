import { Op } from "sequelize";
import Brand from "../models/brand.model.js";
import Product from "../../products/models/product.model.js"; // seedha model (delete ki jaanch)
import { Shop } from "../../shops/index.js";
import { isPlatform, canSeeShared, canEditShared, sharedVisibleWhere } from "../../authentication/index.js";
import { saveImage, removeFile } from "../../../core/storage.js";
import { uniqueSlug } from "../../../core/slug.js";
import AppError from "../../../core/AppError.js";

// Kaun kya (categories jaisa, authentication ke shared helpers se):
//   platform (SUPER_ADMIN) -> sab dekhe/badle; banate waqt shopId na de to global
//   shop (SHOP_ADMIN)      -> global + apni dekhe; sirf apni badle
// Naam dohraav (chhote-bade akshar barabar):
//   global brand -> kisi bhi brand jaisa nahi (warna kisi shop ko do ek-jaise dikhte)
//   shop brand   -> global aur usi shop ke brands jaisa nahi

const notFound = () => new AppError("Brand not found", 404, { code: "BRAND_NOT_FOUND" });
const escapeLike = (text) => text.replace(/[%_\\]/g, "\\$&");

const serialize = (actor, b) => ({
  id: b.id,
  name: b.name,
  slug: b.slug,
  description: b.description,
  logoUrl: b.logoUrl,
  shopId: b.shopId,
  shop: b.shop ? { id: b.shop.id, name: b.shop.name } : null,
  isGlobal: b.shopId === null,
  status: b.status,
  canEdit: canEditShared(actor, b),
  createdAt: b.createdAt,
  updatedAt: b.updatedAt,
});

const withShop = [{ model: Shop, as: "shop", attributes: ["id", "name"] }];

const findVisible = async (actor, id) => {
  const brand = await Brand.findByPk(id, { include: withShop });
  if (!brand || !canSeeShared(actor, brand)) throw notFound();
  return brand;
};

const findEditable = async (actor, id) => {
  const brand = await findVisible(actor, id);
  if (!canEditShared(actor, brand)) {
    throw new AppError("Global brands can only be changed by platform admins", 403, { code: "BRAND_READ_ONLY" });
  }
  return brand;
};

const assertUniqueName = async (name, shopId, exceptId) => {
  const clash = await Brand.findOne({
    where: {
      name: { [Op.iLike]: escapeLike(name) },
      // global: sab mein dekho; shop: global + usi shop
      ...(shopId === null ? {} : { [Op.or]: [{ shopId: null }, { shopId }] }),
      ...(exceptId ? { id: { [Op.ne]: exceptId } } : {}),
    },
    attributes: ["id"],
  });
  if (clash) throw new AppError("A brand with this name already exists", 409, { code: "BRAND_EXISTS" });
};

const brandSlug = (name, shopId) =>
  uniqueSlug(name, async (slug) => Boolean(await Brand.findOne({ where: { slug, shopId }, attributes: ["id"] })), "brand");

// ---------- APIs ----------
export const listBrands = async (actor, { search, status, scope, shopId, page = 1, limit = 20 }) => {
  const where = { [Op.and]: [sharedVisibleWhere(actor, Op)] };
  if (scope === "global") where.shopId = null;
  if (scope === "shop") where.shopId = isPlatform(actor) ? (shopId ?? { [Op.ne]: null }) : actor.shopId;
  else if (shopId && isPlatform(actor)) where[Op.and].push({ [Op.or]: [{ shopId: null }, { shopId }] });
  if (status) where.status = status;
  if (search) {
    const like = { [Op.iLike]: `%${escapeLike(search)}%` };
    where[Op.and].push({ [Op.or]: [{ name: like }, { description: like }, { slug: like }] });
  }

  const { rows, count } = await Brand.findAndCountAll({
    where,
    include: withShop,
    order: [["name", "ASC"], ["id", "ASC"]],
    limit,
    offset: (page - 1) * limit,
  });
  return {
    brands: rows.map((b) => serialize(actor, b)),
    pagination: { page, limit, total: count, pages: Math.max(1, Math.ceil(count / limit)) },
  };
};

export const getBrand = async (actor, id) => serialize(actor, await findVisible(actor, id));

export const createBrand = async (actor, data) => {
  let shopId = Number(actor.shopId) || null;
  if (isPlatform(actor)) {
    shopId = data.shopId ?? null;
    if (shopId && !(await Shop.findByPk(shopId))) throw new AppError("Shop not found", 400, { code: "SHOP_NOT_FOUND" });
  }
  await assertUniqueName(data.name, shopId);
  const brand = await Brand.create({
    name: data.name,
    description: data.description,
    status: data.status,
    shopId,
    slug: await brandSlug(data.name, shopId),
  });
  return getBrand(actor, brand.id);
};

export const updateBrand = async (actor, id, changes) => {
  const brand = await findEditable(actor, id);
  const update = { ...changes };
  if (changes.name !== undefined && changes.name !== brand.name) {
    await assertUniqueName(changes.name, brand.shopId, brand.id);
    update.slug = await brandSlug(changes.name, brand.shopId);
  }
  await brand.update(update);
  return getBrand(actor, brand.id);
};

export const setBrandStatus = async (actor, id, status) => {
  const brand = await findEditable(actor, id);
  await brand.update({ status });
  return getBrand(actor, brand.id);
};

/** Jis brand ke products hain (kisi bhi shop ke) wo delete nahi */
export const deleteBrand = async (actor, id) => {
  const brand = await findEditable(actor, id);
  const productCount = await Product.count({ where: { brandId: brand.id } });
  if (productCount) {
    throw new AppError("Move or deactivate the products of this brand first", 409, {
      code: "BRAND_HAS_PRODUCTS",
      params: { count: productCount },
    });
  }
  const logoKey = brand.logoKey;
  await brand.destroy();
  await removeFile(logoKey);
};

export const uploadLogo = async (actor, id, image) => {
  const brand = await findEditable(actor, id);
  const { url, key } = await saveImage(image, "brands");
  const oldKey = brand.logoKey;
  await brand.update({ logoUrl: url, logoKey: key });
  await removeFile(oldKey);
  return getBrand(actor, brand.id);
};

export const removeLogo = async (actor, id) => {
  const brand = await findEditable(actor, id);
  const oldKey = brand.logoKey;
  await brand.update({ logoUrl: null, logoKey: null });
  await removeFile(oldKey);
  return getBrand(actor, brand.id);
};

/** Customers ke liye (login nahi): global + us shop ke CHALU brands */
export const getPublicBrands = async (shopId) => {
  const id = Number(shopId);
  const shopOk = Number.isInteger(id) && id > 0 && (await Shop.findOne({ where: { id, status: "active" }, attributes: ["id"] }));
  const brands = await Brand.findAll({
    where: { status: "active", [Op.or]: [{ shopId: null }, ...(shopOk ? [{ shopId: id }] : [])] },
    attributes: ["id", "name", "slug", "description", "logoUrl"],
    order: [["name", "ASC"]],
  });
  return brands.map((b) => b.get({ plain: true }));
};
