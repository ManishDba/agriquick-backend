import * as cart from "../services/cart.service.js";
import * as wishlist from "../services/wishlist.service.js";
import * as catalog from "../services/catalog.service.js";

const sendCart = (res, data, status = 200) => res.status(status).json({ success: true, cart: data });

// Bina login (guest): user nahi to "site ki shop" (x-shop-id / DEFAULT_SHOP_ID) wala khaali actor
const viewer = (req) => req.user || { id: null, shopId: req.shopId ? Number(req.shopId) || null : null };

// Shops + catalog (guest bhi)
export const shops = async (req, res) => res.json({ success: true, shops: await catalog.listShoppingShops() });
export const catalogList = async (req, res) => res.json({ success: true, ...(await catalog.listCatalog(viewer(req), req.validated)) });
export const catalogProduct = async (req, res) => res.json({ success: true, ...(await catalog.getCatalogProduct(viewer(req), req.params.productId, req.validated)) });
export const storefront = async (req, res) => res.json({ success: true, ...(await catalog.storefront(viewer(req), req.validated)) });
export const guestPreview = async (req, res) => sendCart(res, await cart.previewGuestCart(req.validated, viewer(req).shopId));
export const merge = async (req, res) => {
  const { cart: data, skipped } = await cart.mergeGuestCart(req.user, req.validated);
  res.json({ success: true, cart: data, skipped });
};

// Cart
export const get = async (req, res) => sendCart(res, await cart.getCart(req.user, req.validated));
export const addItem = async (req, res) => sendCart(res, await cart.addItem(req.user, req.validated), 201);
export const updateItem = async (req, res) => sendCart(res, await cart.updateItem(req.user, req.params.itemId, req.validated));
export const removeItem = async (req, res) => sendCart(res, await cart.removeItem(req.user, req.params.itemId));
export const clear = async (req, res) => sendCart(res, await cart.clearCart(req.user, req.validated));
export const validate = async (req, res) => sendCart(res, await cart.validateCart(req.user, req.validated));

// Wishlist
export const wishlistGet = async (req, res) => res.json({ success: true, ...(await wishlist.getWishlist(req.user, req.validated)) });
export const wishlistAdd = async (req, res) =>
  res.json({ success: true, ...(await wishlist.addToWishlist(req.user, req.params.productId, req.validated)) });
export const wishlistRemove = async (req, res) =>
  res.json({ success: true, ...(await wishlist.removeFromWishlist(req.user, req.params.productId, req.validated)) });
