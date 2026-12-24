import router from "./routes/cart.routes.js";
import { CartItem, WishlistItem } from "./models/index.js";
import { buildCart, assertCartReady } from "./services/cart.service.js";
import { resolveShoppingShop, saleLine, loadVariantRows, packName } from "./services/catalog.service.js";

// Cart & Wishlist: /api/cart (customer ki shop-wise cart + wishlist, shop ka catalog).
// Orders module: assertCartReady(userId, shopId, { transaction }) -> pakki jaanchi cart (warna 409);
//   saleLine (bikri line ka GST/discount hisaab), resolveShoppingShop (customer ki shop).
// POS module: loadVariantRows (shop ka daam / bikta hai ya nahi), packName.
// Band: .env mein FEATURE_CART=false
export { CartItem, WishlistItem, buildCart, assertCartReady, resolveShoppingShop, saleLine, loadVariantRows, packName };

export default {
  name: "cart",
  basePath: "cart",
  router,
  alwaysEnabled: false,
};
