import { Op } from "sequelize";
import Category from "../models/category.model.js";
import Product from "../../products/models/product.model.js"; // seedha model (delete ki jaanch)
import { Shop } from "../../shops/index.js";
import { isPlatform, canSeeShared, canEditShared, sharedVisibleWhere } from "../../authentication/index.js";
import { saveImage, removeFile } from "../../../core/storage.js";
import { uniqueSlug } from "../../../core/slug.js";
import AppError from "../../../core/AppError.js";

// Kaun kya:
//   platform (SUPER_ADMIN) -> sab dekhe/badle; banate waqt shopId na de to global
//   shop (SHOP_ADMIN)      -> global + apni shop ki dekhe; sirf apni shop ki badle
// Nesting: shop category global ke andar ban sakti hai; global kabhi shop category ke andar nahi.

const MAX_DEPTH = () => Math.max(1, Number(process.env.CATEGORY_MAX_DEPTH) || 3);

const notFound = () => new AppError("Category not found", 404, { code: "CATEGORY_NOT_FOUND" });

// ---------- ped (tree) ki halki jaankari: paths, depth, bachche ----------
const loadIndex = async () => {
  const rows = await Category.findAll({ attributes: ["id", "name", "parentId", "shopId", "status"], raw: true });
  const byId = new Map(rows.map((r) => [r.id, r]));
  const childrenOf = new Map();
  for (const r of rows) {
    if (!childrenOf.has(r.parentId)) childrenOf.set(r.parentId, []);
    childrenOf.get(r.parentId).push(r);
  }
  return { byId, childrenOf };
};

/** Upar se neeche tak: [root, ..., khud] */
const ancestry = (index, id) => {
  const chain = [];
  for (let node = index.byId.get(id); node; node = index.byId.get(node.parentId)) chain.unshift(node);
  return chain;
};

/** Is category ke neeche kitne level (khud = 1) */
const subtreeHeight = (index, id) => {
  const kids = index.childrenOf.get(id) || [];
  return 1 + (kids.length ? Math.max(...kids.map((k) => subtreeHeight(index, k.id))) : 0);
};

const isDescendant = (index, ancestorId, id) => ancestry(index, id).some((n) => n.id === ancestorId);

// ---------- pahunch ----------
// Global/shop niyam authentication module ke shared helpers se (brands bhi yahi use karta hai)
const canSee = canSeeShared;
const canEdit = canEditShared;
const visibleWhere = (actor) => sharedVisibleWhere(actor, Op);

const findVisible = async (actor, id) => {
  const category = await Category.findByPk(id, { include: [{ model: Shop, as: "shop", attributes: ["id", "name"] }] });
  if (!category || !canSee(actor, category)) throw notFound();
  return category;
};

const assertEditable = (actor, category) => {
  if (!canEdit(actor, category)) {
    throw new AppError("Global categories can only be changed by platform admins", 403, { code: "CATEGORY_READ_ONLY" });
  }
};

// ---------- bahar bhejne layak ----------
const serialize = (actor, c, index) => {
  const chain = ancestry(index, c.id);
  const kids = index.childrenOf.get(c.id) || [];
  return {
    id: c.id,
    name: c.name,
    slug: c.slug,
    description: c.description,
    imageUrl: c.imageUrl,
    parentId: c.parentId,
    shopId: c.shopId,
    shop: c.shop ? { id: c.shop.id, name: c.shop.name } : null,
    isGlobal: c.shopId === null,
    status: c.status,
    sortOrder: c.sortOrder,
    depth: chain.length, // 1 = sabse upar
    path: chain.map((n) => n.name), // ["Beej", "Sabzi ke beej"]
    childCount: kids.filter((k) => canSee(actor, k)).length,
    canEdit: canEdit(actor, c),
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
};

// ---------- niyam: parent, depth, naam ----------
/**
 * Naya parent sahi hai?  target = category kis shop ki hai (null = global)
 * height = khud + neeche ke level (naye ke liye 1)
 */
const checkParent = (actor, index, { parentId, targetShopId, selfId = null, height = 1 }) => {
  if (parentId === null) return;
  const parent = index.byId.get(parentId);
  if (!parent || !canSee(actor, parent)) throw new AppError("Parent category not found", 400, { code: "PARENT_NOT_FOUND" });
  // Global ke andar global/shop; shop ke andar sirf usi shop ki
  if (parent.shopId !== null && parent.shopId !== targetShopId) {
    throw new AppError("This parent category belongs to another shop", 400, { code: "PARENT_INVALID" });
  }
  if (selfId !== null && (parentId === selfId || isDescendant(index, selfId, parentId))) {
    throw new AppError("A category cannot be placed inside itself", 400, { code: "CATEGORY_CYCLE" });
  }
  const depth = ancestry(index, parentId).length + height;
  if (depth > MAX_DEPTH()) {
    throw new AppError("Too many levels", 400, { code: "CATEGORY_MAX_DEPTH", params: { max: MAX_DEPTH() } });
  }
};

/** Ek hi jagah (same parent) do category ka ek naam nahi - us shop ko dikhne wali siblings mein */
const assertUniqueName = async ({ name, parentId, targetShopId, selfId = null }) => {
  const clash = await Category.findOne({
    where: {
      parentId,
      name: { [Op.iLike]: name.replace(/[%_\\]/g, "\\$&") },
      [Op.or]: [{ shopId: null }, ...(targetShopId ? [{ shopId: targetShopId }] : [])],
      ...(selfId ? { id: { [Op.ne]: selfId } } : {}),
    },
    attributes: ["id"],
  });
  if (clash) throw new AppError("A category with this name already exists here", 409, { code: "CATEGORY_EXISTS" });
};

const categorySlug = (name, shopId) =>
  uniqueSlug(name, async (slug) => Boolean(await Category.findOne({ where: { slug, shopId }, attributes: ["id"] })), "category");

/** Category aur uske neeche ki saari categories ki ids (products filter: "Beej" mein sab beej) */
export const descendantIds = async (categoryId) => {
  const index = await loadIndex();
  const ids = [];
  const walk = (id) => {
    ids.push(id);
    for (const child of index.childrenOf.get(id) || []) walk(child.id);
  };
  if (index.byId.has(categoryId)) walk(categoryId);
  return ids;
};

// ---------- APIs ----------
export const listCategories = async (actor, { search, status, scope, parentId, shopId, page = 1, limit = 20 }) => {
  const where = { [Op.and]: [visibleWhere(actor)] };
  if (scope === "global") where.shopId = null;
  if (scope === "shop") where.shopId = isPlatform(actor) ? (shopId ?? { [Op.ne]: null }) : actor.shopId;
  else if (shopId && isPlatform(actor)) where[Op.and].push({ [Op.or]: [{ shopId: null }, { shopId }] });
  if (status) where.status = status;
  if (parentId === "root") where.parentId = null;
  else if (parentId) where.parentId = parentId;
  if (search) {
    const like = { [Op.iLike]: `%${search.replace(/[%_\\]/g, "\\$&")}%` };
    where[Op.and].push({ [Op.or]: [{ name: like }, { description: like }, { slug: like }] });
  }

  const [{ rows, count }, index] = await Promise.all([
    Category.findAndCountAll({
      where,
      include: [{ model: Shop, as: "shop", attributes: ["id", "name"] }],
      order: [["sortOrder", "ASC"], ["name", "ASC"], ["id", "ASC"]],
      limit,
      offset: (page - 1) * limit,
    }),
    loadIndex(),
  ]);

  return {
    categories: rows.map((c) => serialize(actor, c, index)),
    pagination: { page, limit, total: count, pages: Math.max(1, Math.ceil(count / limit)) },
  };
};

/**
 * Parent chunne ke liye poora ped (nested). Platform: global + (shopId diya to) us shop ki.
 * Shop admin: global + apni.
 */
export const getTree = async (actor, { shopId } = {}) => {
  const targetShopId = isPlatform(actor) ? shopId ?? null : Number(actor.shopId);
  const rows = await Category.findAll({
    where: { [Op.or]: [{ shopId: null }, ...(targetShopId ? [{ shopId: targetShopId }] : [])] },
    attributes: ["id", "name", "parentId", "shopId", "status", "sortOrder"],
    order: [["sortOrder", "ASC"], ["name", "ASC"]],
    raw: true,
  });
  const nodes = new Map(rows.map((r) => [r.id, { ...r, isGlobal: r.shopId === null, canEdit: canEdit(actor, r), children: [] }]));
  const roots = [];
  for (const node of nodes.values()) {
    const parent = nodes.get(node.parentId);
    (parent ? parent.children : roots).push(node);
  }
  return { tree: roots, maxDepth: MAX_DEPTH() };
};

export const getCategory = async (actor, id) => {
  const [category, index] = await Promise.all([findVisible(actor, id), loadIndex()]);
  const children = await Category.findAll({
    where: { parentId: category.id, [Op.and]: [visibleWhere(actor)] },
    include: [{ model: Shop, as: "shop", attributes: ["id", "name"] }],
    order: [["sortOrder", "ASC"], ["name", "ASC"]],
  });
  const parent = category.parentId ? index.byId.get(category.parentId) : null;
  return {
    ...serialize(actor, category, index),
    parent: parent ? { id: parent.id, name: parent.name } : null,
    children: children.map((c) => serialize(actor, c, index)),
  };
};

export const createCategory = async (actor, data) => {
  let targetShopId = Number(actor.shopId) || null;
  if (isPlatform(actor)) {
    targetShopId = data.shopId ?? null;
    if (targetShopId && !(await Shop.findByPk(targetShopId))) {
      throw new AppError("Shop not found", 400, { code: "SHOP_NOT_FOUND" });
    }
  }

  const index = await loadIndex();
  checkParent(actor, index, { parentId: data.parentId, targetShopId });
  await assertUniqueName({ name: data.name, parentId: data.parentId, targetShopId });

  const category = await Category.create({
    name: data.name,
    description: data.description,
    parentId: data.parentId,
    status: data.status,
    sortOrder: data.sortOrder,
    shopId: targetShopId,
    slug: await categorySlug(data.name, targetShopId),
  });
  return getCategory(actor, category.id);
};

export const updateCategory = async (actor, id, changes) => {
  const category = await findVisible(actor, id);
  assertEditable(actor, category);
  const index = await loadIndex();

  const parentId = changes.parentId !== undefined ? changes.parentId : category.parentId;
  if (changes.parentId !== undefined && changes.parentId !== category.parentId) {
    checkParent(actor, index, {
      parentId,
      targetShopId: category.shopId,
      selfId: category.id,
      height: subtreeHeight(index, category.id),
    });
    // Global category ke andar doosri shops ki subcategories ho sakti hain: global ko shop ke andar nahi
  }
  const name = changes.name ?? category.name;
  if (changes.name !== undefined || changes.parentId !== undefined) {
    await assertUniqueName({ name, parentId, targetShopId: category.shopId, selfId: category.id });
  }

  const update = { ...changes };
  if (changes.name && changes.name !== category.name) update.slug = await categorySlug(changes.name, category.shopId);
  await category.update(update);
  return getCategory(actor, category.id);
};

export const setCategoryStatus = async (actor, id, status) => {
  const category = await findVisible(actor, id);
  assertEditable(actor, category);
  await category.update({ status });
  return getCategory(actor, category.id);
};

/** Jiske andar subcategories ya products hain (kisi bhi shop ke) wo delete nahi. */
export const deleteCategory = async (actor, id) => {
  const category = await findVisible(actor, id);
  assertEditable(actor, category);
  const childCount = await Category.count({ where: { parentId: category.id } });
  if (childCount) {
    throw new AppError("Remove or move the subcategories first", 409, {
      code: "CATEGORY_HAS_CHILDREN",
      params: { count: childCount },
    });
  }
  const productCount = await Product.count({ where: { categoryId: category.id } });
  if (productCount) {
    throw new AppError("Move or deactivate the products of this category first", 409, {
      code: "CATEGORY_HAS_PRODUCTS",
      params: { count: productCount },
    });
  }
  const imageKey = category.imageKey;
  await category.destroy();
  await removeFile(imageKey);
};

export const uploadImage = async (actor, id, image) => {
  const category = await findVisible(actor, id);
  assertEditable(actor, category);
  const { url, key } = await saveImage(image, "categories");
  const oldKey = category.imageKey;
  await category.update({ imageUrl: url, imageKey: key });
  await removeFile(oldKey);
  return getCategory(actor, category.id);
};

export const removeImage = async (actor, id) => {
  const category = await findVisible(actor, id);
  assertEditable(actor, category);
  const oldKey = category.imageKey;
  await category.update({ imageUrl: null, imageKey: null });
  await removeFile(oldKey);
  return getCategory(actor, category.id);
};

/**
 * Customers ke liye (login nahi): global + us shop ki CHALU categories ka ped.
 * Band category ke saath uske neeche ki sab bhi chhup jaati hain.
 */
export const getPublicTree = async (shopId) => {
  const id = Number(shopId);
  const withShop = Number.isInteger(id) && id > 0 && (await Shop.findOne({ where: { id, status: "active" }, attributes: ["id"] }));
  const rows = await Category.findAll({
    where: { status: "active", [Op.or]: [{ shopId: null }, ...(withShop ? [{ shopId: id }] : [])] },
    attributes: ["id", "name", "slug", "description", "imageUrl", "parentId", "sortOrder"],
    order: [["sortOrder", "ASC"], ["name", "ASC"]],
    raw: true,
  });
  const nodes = new Map(rows.map(({ sortOrder, ...r }) => [r.id, { ...r, children: [] }])); // eslint-disable-line no-unused-vars
  const roots = [];
  for (const node of nodes.values()) {
    if (node.parentId === null) roots.push(node);
    else nodes.get(node.parentId)?.children.push(node); // parent band/chhupa -> ye bhi nahi
  }
  return roots;
};
