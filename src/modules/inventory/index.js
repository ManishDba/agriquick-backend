import router from "./routes/inventory.routes.js";
import { StockItem, StockMovement, InventorySetting } from "./models/index.js";
import { applyStockMovement, reserveStock, releaseStock } from "./services/inventory.service.js";

// Inventory & Stock: /api/inventory (shop + pack size ka stock, itihaas, min level, settings).
// Purchases/orders module: applyStockMovement (kharid +, bikri -), reserveStock / releaseStock (order).
// Band: .env mein FEATURE_INVENTORY=false
export { StockItem, StockMovement, InventorySetting, applyStockMovement, reserveStock, releaseStock };

export default {
  name: "inventory",
  basePath: "inventory",
  router,
  alwaysEnabled: false,
};
