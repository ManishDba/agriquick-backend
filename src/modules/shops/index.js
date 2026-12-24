import Shop from "./models/shop.model.js";
import router from "./routes/shop.routes.js";
import { resolveActorShop, onShopStatusChange, getShop, listShops, loadShopFeatures } from "./services/shop.service.js";

// Shop management: /api/shops
// Model doosre modules bhi lete hain (users, products, orders... shop_id se jude hain).
// Shops multi-shop ki neev hain, isliye ye module band nahi hota.
export { Shop, resolveActorShop, onShopStatusChange, getShop, listShops, loadShopFeatures };

export default {
  name: "shops",
  basePath: "shops",
  router,
  alwaysEnabled: true,
};
