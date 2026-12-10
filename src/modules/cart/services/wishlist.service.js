import AppError from "../../../core/AppError.js";
import { WishlistItem } from "../models/index.js";
import { LIMITS } from "../config/cart.options.js";
import { resolveShoppingShop, loadVariantRows, productCards } from "./catalog.service.js";

// Customer ki wishlist (product, har shop ki alag). Product band / stock khatam ho jaye to bhi
// list mein rehta hai, card par haalat dikhti hai ("unavailable" / "out_of_stock").

export const getWishlist = async (actor, { shopId: rawShopId }) => {
  const shopId = await resolveShoppingShop(actor, rawShopId);
  const rows = await WishlistItem.findAll({ where: { userId: actor.id, shopId }, order: [["createdAt", "DESC"], ["id", "DESC"]] });
  return { shopId, products: await productCards(shopId, actor.id, rows.map((r) => r.productId)) };
};

/** Jodo (pehle se ho to kuch nahi). Product is shop mein dikhta ho aur chalu ho. */
export const addToWishlist = async (actor, productId, { shopId: rawShopId }) => {
  const shopId = await resolveShoppingShop(actor, rawShopId);
  const rows = await loadVariantRows(shopId, { productIds: [productId] });
  if (!rows.length) throw new AppError("Product not found", 404, { code: "PRODUCT_NOT_FOUND" });
  if (rows[0].productStatus !== "active") throw new AppError("This product is not available", 409, { code: "PRODUCT_UNAVAILABLE" });

  const where = { userId: actor.id, shopId, productId };
  if (!(await WishlistItem.findOne({ where }))) {
    if ((await WishlistItem.count({ where: { userId: actor.id, shopId } })) >= LIMITS.wishlist) {
      throw new AppError("Wishlist is full", 409, { code: "WISHLIST_FULL", params: { max: LIMITS.wishlist } });
    }
    await WishlistItem.findOrCreate({ where, defaults: where });
  }
  return { shopId, productId, inWishlist: true };
};

/** Hatao (na ho to bhi theek: dobara click se galti nahi) */
export const removeFromWishlist = async (actor, productId, { shopId: rawShopId }) => {
  const shopId = await resolveShoppingShop(actor, rawShopId);
  await WishlistItem.destroy({ where: { userId: actor.id, shopId, productId } });
  return { shopId, productId, inWishlist: false };
};
