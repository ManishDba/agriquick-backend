import { Op, QueryTypes, UniqueConstraintError } from "sequelize";
import sequelize from "../../../config/db.js";
import AppError from "../../../core/AppError.js";
import { saveImage, removeFile } from "../../../core/storage.js";
import { User, isPlatform } from "../../authentication/index.js";
import { Shop } from "../../shops/index.js";
import { Product } from "../../products/index.js";
import { Order, OrderItem } from "../../orders/index.js";
import { notify, notifyShopUsers } from "../../notifications/index.js";
import { ProductReview, ReviewImage } from "../models/index.js";
import { REVIEWABLE_ORDER_STATUSES, LIMITS } from "../config/review.options.js";

// Reviews & ratings: customer sirf apne POORE HUE order ke product ka review likhta hai (order + product = ek review).
// Sab dekhte hain PUBLISHED reviews (+ apna, chhupa ho to bhi). Shop admin apni shop ke reviews par jawab deta hai,
// super admin galat review chhupata hai (HIDDEN, wajah ke saath). Average / ginti sirf PUBLISHED se.

const round1 = (v) => Math.round(Number(v || 0) * 10) / 10;
const fieldError = (status, code, path, params) => {
  const err = new AppError(code, status, { code, params });
  err.details = { [path]: code };
  return err;
};
const notFound = () => new AppError("Review not found", 404, { code: "REVIEW_NOT_FOUND" });
const denied = () => new AppError("You do not have permission to do this", 403, { code: "PERMISSION_DENIED" });

const canReply = (actor) => actor.role.scope === "shop" && actor.permissions.includes("review.reply");
const canModerate = (actor) => isPlatform(actor) && actor.permissions.includes("review.moderate");

/** "Ramesh Patil" -> "Ramesh P." (doosron ko poora naam nahi) */
const publicName = (name) => {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return null;
  return parts.length > 1 ? `${parts[0]} ${parts.at(-1)[0].toUpperCase()}.` : parts[0];
};

const imageList = (r) => (r.images || []).slice().sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id).map((i) => ({ id: i.id, url: i.url }));

/** Sab ke liye (product page): naam chhota, moderation ki jaankari sirf likhne wale ko */
const serializePublic = (r, actor) => {
  const mine = r.customerId === actor.id;
  return {
    id: r.id,
    productId: r.productId,
    rating: r.rating,
    title: r.title,
    comment: r.comment,
    variantName: r.variantName,
    images: imageList(r),
    author: mine ? r.customer?.name || null : publicName(r.customer?.name),
    verifiedPurchase: true, // sirf poore hue order par review banta hai
    mine,
    status: mine ? r.status : undefined,
    hiddenReason: mine ? r.hiddenReason : undefined,
    reply: r.reply ? { text: r.reply, at: r.repliedAt, shopName: r.shop?.name || null } : null,
    shop: r.shop ? { id: r.shop.id, name: r.shop.name } : null,
    createdAt: r.createdAt,
    editedAt: r.editedAt,
  };
};

/** Shop admin / super admin / apna (mine): poori jaankari */
const serializeFull = (r) => ({
  id: r.id,
  productId: r.productId,
  product: r.product ? { id: r.product.id, name: r.product.name } : null,
  shop: r.shop ? { id: r.shop.id, name: r.shop.name } : null,
  order: r.order ? { id: r.order.id, orderNumber: r.order.orderNumber } : { id: r.orderId },
  customer: r.customer ? { id: r.customer.id, name: r.customer.name } : null,
  rating: r.rating,
  title: r.title,
  comment: r.comment,
  variantName: r.variantName,
  images: imageList(r),
  status: r.status,
  hiddenReason: r.hiddenReason,
  hiddenNote: r.hiddenNote,
  hiddenAt: r.hiddenAt,
  reply: r.reply ? { text: r.reply, at: r.repliedAt, by: r.replier ? { id: r.replier.id, name: r.replier.name } : null } : null,
  createdAt: r.createdAt,
  editedAt: r.editedAt,
});

const fullInclude = [
  { model: ReviewImage, as: "images" },
  { model: Product, as: "product", attributes: ["id", "name"] },
  { model: Shop, as: "shop", attributes: ["id", "name"] },
  { model: Order, as: "order", attributes: ["id", "orderNumber"] },
  { model: User, as: "customer", attributes: ["id", "name"] },
  { model: User, as: "replier", attributes: ["id", "name"] },
];
const loadFull = async (id) => serializeFull(await ProductReview.findByPk(id, { include: fullInclude }));

// ---------- rating ka saar ----------
/** { average, count, distribution: { 5: n, 4: n, ... } } ek product ka (sirf PUBLISHED) */
export const productSummary = async (productId) => {
  const rows = await ProductReview.findAll({
    where: { productId, status: "PUBLISHED" },
    attributes: ["rating", [sequelize.fn("COUNT", sequelize.col("id")), "n"]],
    group: ["rating"],
    raw: true,
  });
  const distribution = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
  let count = 0;
  let sum = 0;
  for (const r of rows) {
    distribution[r.rating] = Number(r.n);
    count += Number(r.n);
    sum += Number(r.n) * r.rating;
  }
  return { average: count ? round1(sum / count) : 0, count, distribution };
};

/** Kai products (catalog cards): { [productId]: { average, count } } */
export const summaries = async ({ productIds }) => {
  if (!productIds.length) return { summaries: {} };
  const rows = await sequelize.query(
    `SELECT product_id AS "productId", AVG(rating)::float AS average, COUNT(*)::int AS count
     FROM product_reviews WHERE status = 'PUBLISHED' AND product_id IN (:ids) GROUP BY product_id`,
    { replacements: { ids: productIds }, type: QueryTypes.SELECT }
  );
  return { summaries: Object.fromEntries(rows.map((r) => [r.productId, { average: round1(r.average), count: r.count }])) };
};

// ---------- product page ----------
const ORDER_BY = {
  newest: [["createdAt", "DESC"], ["id", "DESC"]],
  oldest: [["createdAt", "ASC"], ["id", "ASC"]],
  highest: [["rating", "DESC"], ["createdAt", "DESC"]],
  lowest: [["rating", "ASC"], ["createdAt", "DESC"]],
};

export const listProductReviews = async (actor, productId, { rating, withImages, sort = "newest", page = 1, limit = 10 }) => {
  const product = await Product.findByPk(productId, { attributes: ["id", "name", "shopId"] });
  if (!product) throw new AppError("Product not found", 404, { code: "PRODUCT_NOT_FOUND" });
  const where = { productId, [Op.or]: [{ status: "PUBLISHED" }, { customerId: actor.id }] };
  if (rating) where.rating = rating;
  if (withImages) where.id = { [Op.in]: sequelize.literal("(SELECT review_id FROM review_images)") };
  const [{ rows, count }, summary] = await Promise.all([
    ProductReview.findAndCountAll({
      where,
      include: [
        { model: ReviewImage, as: "images" },
        { model: User, as: "customer", attributes: ["id", "name"] },
        { model: Shop, as: "shop", attributes: ["id", "name"] },
      ],
      order: ORDER_BY[sort],
      limit,
      offset: (page - 1) * limit,
      distinct: true,
    }),
    productSummary(productId),
  ]);
  return {
    product: { id: product.id, name: product.name },
    summary,
    reviews: rows.map((r) => serializePublic(r, actor)),
    pagination: { page, limit, total: count, pages: Math.max(1, Math.ceil(count / limit)) },
  };
};

// ---------- customer: kya review kar sakta hai ----------
/** Poore hue orders ke products jinka review abhi nahi likha (har order + product ek baar) */
export const eligiblePurchases = async (actor, { productId } = {}) => {
  const rows = await sequelize.query(
    `SELECT DISTINCT ON (o.id, oi.product_id)
            o.id AS "orderId", o.order_number AS "orderNumber", o.shop_id AS "shopId", s.name AS "shopName",
            COALESCE(o.delivered_at, o.updated_at) AS "completedAt",
            oi.product_id AS "productId", oi.product_name AS "productName", oi.variant_name AS "variantName", oi.image
     FROM orders o
     JOIN order_items oi ON oi.order_id = o.id
     JOIN shops s ON s.id = o.shop_id
     JOIN products p ON p.id = oi.product_id
     LEFT JOIN product_reviews r ON r.order_id = o.id AND r.product_id = oi.product_id
     WHERE o.customer_id = :me AND o.status IN (:statuses) AND r.id IS NULL ${productId ? "AND oi.product_id = :productId" : ""}
     ORDER BY o.id DESC, oi.product_id, oi.id
     LIMIT 50`,
    { replacements: { me: actor.id, statuses: REVIEWABLE_ORDER_STATUSES, productId: productId || null }, type: QueryTypes.SELECT }
  );
  return { purchases: rows };
};

/** Customer ke apne reviews (chhupe bhi, wajah ke saath) */
export const listMine = async (actor, { page = 1, limit = 10 }) => {
  const { rows, count } = await ProductReview.findAndCountAll({
    where: { customerId: actor.id },
    include: fullInclude,
    order: ORDER_BY.newest,
    limit,
    offset: (page - 1) * limit,
    distinct: true,
  });
  return { reviews: rows.map(serializeFull), pagination: { page, limit, total: count, pages: Math.max(1, Math.ceil(count / limit)) } };
};

// ---------- customer: likhna / badalna / mitana ----------
const saveImages = async (images) => {
  const saved = [];
  try {
    for (const img of images) saved.push(await saveImage(img, "reviews"));
  } catch (err) {
    await Promise.all(saved.map((s) => removeFile(s.key)));
    throw err;
  }
  return saved;
};

/** Order poora + is product ka ho, warna saaf wajah */
const assertPurchase = async (actor, { orderId, productId }, transaction) => {
  const order = await Order.findOne({ where: { id: orderId, customerId: actor.id }, transaction, ...(transaction ? { lock: transaction.LOCK.UPDATE } : {}) });
  if (!order) throw fieldError(404, "REVIEW_ORDER_NOT_FOUND", "orderId");
  if (!REVIEWABLE_ORDER_STATUSES.includes(order.status)) throw fieldError(409, "REVIEW_ORDER_NOT_COMPLETED", "orderId", { status: order.status });
  const item = await OrderItem.findOne({ where: { orderId, productId }, order: [["id", "ASC"]], transaction });
  if (!item) throw fieldError(409, "REVIEW_PRODUCT_NOT_IN_ORDER", "productId");
  return { order, item };
};

export const createReview = async (actor, { orderId, productId, rating, title, comment }, images = []) => {
  await assertPurchase(actor, { orderId, productId }); // file save se pehle saaf galti
  if (await ProductReview.findOne({ where: { orderId, productId }, attributes: ["id"] })) throw new AppError("You have already reviewed this purchase", 409, { code: "REVIEW_ALREADY_EXISTS" });
  const saved = await saveImages(images);
  let id;
  try {
    id = await sequelize.transaction(async (transaction) => {
      const { order, item } = await assertPurchase(actor, { orderId, productId }, transaction);
      const review = await ProductReview.create({ productId, shopId: order.shopId, customerId: actor.id, orderId, variantName: item.variantName, rating, title, comment }, { transaction });
      if (saved.length) await ReviewImage.bulkCreate(saved.map((s, i) => ({ reviewId: review.id, url: s.url, imageKey: s.key, sortOrder: i })), { transaction });
      await notifyShopUsers(
        order.shopId,
        "review.reply",
        {
          type: "review.new",
          link: `/dashboard/reviews?review=${review.id}`,
          data: { reviewId: review.id, productId, productName: item.productName, customerName: actor.name, rating, orderNumber: order.orderNumber },
          dedupeKey: `review:${review.id}:new`,
        },
        { transaction }
      );
      return review.id;
    });
  } catch (err) {
    await Promise.all(saved.map((s) => removeFile(s.key)));
    if (err instanceof UniqueConstraintError) throw new AppError("You have already reviewed this purchase", 409, { code: "REVIEW_ALREADY_EXISTS" });
    throw err;
  }
  return loadFull(id);
};

/** Apna review (+ tasveerein). Transaction ho to row lock (ek saath do badlaav ek ke baad ek) */
const findOwn = async (actor, id, transaction) => {
  const review = await ProductReview.findOne({ where: { id, customerId: actor.id }, transaction, ...(transaction ? { lock: transaction.LOCK.UPDATE } : {}) });
  if (!review) throw notFound();
  const images = await ReviewImage.findAll({ where: { reviewId: review.id }, transaction });
  return { review, images };
};

/** Apna review badlo: rating / title / comment, tasveer hatao (removeImageIds) / jodo (max 3) */
export const updateReview = async (actor, id, { removeImageIds = [], ...changes }, images = []) => {
  const current = await findOwn(actor, id);
  const keep = current.images.filter((i) => !removeImageIds.includes(i.id));
  if (removeImageIds.some((rid) => !current.images.some((i) => i.id === rid))) throw fieldError(400, "REVIEW_IMAGE_NOT_FOUND", "removeImageIds");
  if (keep.length + images.length > LIMITS.images) throw fieldError(400, "REVIEW_IMAGE_LIMIT", "images", { max: LIMITS.images });
  const saved = await saveImages(images);
  let removed = [];
  try {
    await sequelize.transaction(async (transaction) => {
      const { review, images: now } = await findOwn(actor, id, transaction);
      removed = now.filter((i) => removeImageIds.includes(i.id));
      const left = now.length - removed.length;
      if (left + saved.length > LIMITS.images) throw fieldError(400, "REVIEW_IMAGE_LIMIT", "images", { max: LIMITS.images });
      if (removed.length) await ReviewImage.destroy({ where: { id: removed.map((i) => i.id) }, transaction });
      if (saved.length) await ReviewImage.bulkCreate(saved.map((s, i) => ({ reviewId: review.id, url: s.url, imageKey: s.key, sortOrder: left + i })), { transaction });
      await review.update({ ...changes, editedAt: new Date() }, { transaction });
    });
  } catch (err) {
    await Promise.all(saved.map((s) => removeFile(s.key)));
    throw err;
  }
  await Promise.all(removed.map((i) => removeFile(i.imageKey))); // pakka hone ke baad hi file mitao
  return loadFull(id);
};

export const deleteReview = async (actor, id) => {
  const { review, images } = await findOwn(actor, id);
  const keys = images.map((i) => i.imageKey);
  await review.destroy(); // images cascade
  await Promise.all(keys.map((k) => removeFile(k)));
  return { deleted: true };
};

// ---------- shop admin / super admin ----------
const MANAGE_ORDER = { ...ORDER_BY, unreplied: [[sequelize.literal("reply IS NOT NULL"), "ASC"], ["createdAt", "DESC"]] };

export const listForManage = async (actor, { status, rating, productId, replied, search, sort = "newest", shopId, page = 1, limit = 20 }) => {
  const where = {};
  if (canModerate(actor)) {
    if (shopId) where.shopId = shopId;
  } else if (canReply(actor)) where.shopId = actor.shopId;
  else throw denied();
  const base = { ...where };
  if (status) where.status = status;
  if (rating) where.rating = rating;
  if (productId) where.productId = productId;
  if (replied === "yes") where.reply = { [Op.ne]: null };
  if (replied === "no") where.reply = { [Op.is]: null };
  if (search) {
    const like = `%${search.replace(/[%_\\]/g, "\\$&")}%`;
    where[Op.or] = [{ title: { [Op.iLike]: like } }, { comment: { [Op.iLike]: like } }, { "$product.name$": { [Op.iLike]: like } }, { "$customer.name$": { [Op.iLike]: like } }];
  }
  const [{ rows, count }, stats] = await Promise.all([
    ProductReview.findAndCountAll({ where, include: fullInclude, order: MANAGE_ORDER[sort], limit, offset: (page - 1) * limit, distinct: true, subQuery: false }),
    ProductReview.findOne({
      where: base,
      attributes: [
        [sequelize.fn("COUNT", sequelize.col("id")), "total"],
        [sequelize.literal(`AVG(rating) FILTER (WHERE status = 'PUBLISHED')`), "average"],
        [sequelize.literal(`COUNT(*) FILTER (WHERE reply IS NULL AND status = 'PUBLISHED')`), "unreplied"],
        [sequelize.literal(`COUNT(*) FILTER (WHERE status = 'HIDDEN')`), "hidden"],
      ],
      raw: true,
    }),
  ]);
  return {
    reviews: rows.map(serializeFull),
    stats: { total: Number(stats.total), average: round1(stats.average), unreplied: Number(stats.unreplied), hidden: Number(stats.hidden) },
    pagination: { page, limit, total: count, pages: Math.max(1, Math.ceil(count / limit)) },
  };
};

const findForShop = async (actor, id, transaction) => {
  if (!canReply(actor)) throw denied();
  const review = await ProductReview.findOne({ where: { id, shopId: actor.shopId }, include: [{ model: Product, as: "product", attributes: ["id", "name"] }, { model: Shop, as: "shop", attributes: ["id", "name"] }], transaction });
  if (!review) throw notFound();
  return review;
};

/** Shop ka jawab (naya ya badla). Customer ko suchna (pehli baar). */
export const replyToReview = async (actor, id, { reply }) => {
  await sequelize.transaction(async (transaction) => {
    const review = await findForShop(actor, id, transaction);
    const first = !review.reply;
    await review.update({ reply, repliedBy: actor.id, repliedAt: new Date() }, { transaction });
    if (first) {
      await notify(
        review.customerId,
        { type: "review.reply", shopId: review.shopId, link: `/dashboard/reviews/mine?review=${review.id}`, data: { reviewId: review.id, productId: review.productId, productName: review.product?.name, shopName: review.shop?.name }, dedupeKey: `review:${review.id}:reply` },
        { transaction }
      );
    }
  });
  return loadFull(id);
};

export const removeReply = async (actor, id) => {
  const review = await findForShop(actor, id);
  await review.update({ reply: null, repliedBy: null, repliedAt: null });
  return loadFull(id);
};

/** Super admin: chhupao (wajah zaroori) / wapas dikhao. Chhupane par customer ko suchna. */
export const moderateReview = async (actor, id, { status, reason, note }) => {
  if (!canModerate(actor)) throw denied();
  await sequelize.transaction(async (transaction) => {
    const review = await ProductReview.findByPk(id, { include: [{ model: Product, as: "product", attributes: ["id", "name"] }], transaction, lock: { level: transaction.LOCK.UPDATE, of: ProductReview } });
    if (!review) throw notFound();
    if (review.status === status) throw new AppError("Nothing to change", 409, { code: status === "HIDDEN" ? "REVIEW_ALREADY_HIDDEN" : "REVIEW_ALREADY_PUBLISHED" });
    if (status === "HIDDEN") {
      await review.update({ status, hiddenReason: reason, hiddenNote: note || null, hiddenBy: actor.id, hiddenAt: new Date() }, { transaction });
      await notify(
        review.customerId,
        { type: "review.hidden", shopId: review.shopId, link: `/dashboard/reviews/mine?review=${review.id}`, data: { reviewId: review.id, productId: review.productId, productName: review.product?.name, reason }, dedupeKey: `review:${review.id}:hidden:${Date.now()}` },
        { transaction }
      );
    } else {
      await review.update({ status, hiddenReason: null, hiddenNote: null, hiddenBy: null, hiddenAt: null }, { transaction });
    }
  });
  return loadFull(id);
};

/** Test safai: reviews ki image files (DB rows cascade se) */
export const removeReviewFiles = async (where) => {
  const reviews = await ProductReview.findAll({ where, attributes: ["id"], include: [{ model: ReviewImage, as: "images" }] });
  for (const r of reviews) for (const i of r.images) await removeFile(i.imageKey);
};
