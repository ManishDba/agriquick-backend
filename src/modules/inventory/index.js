import router from "./routes/inventory.routes.js";
import { StockItem, StockMovement, InventorySetting } from "./models/index.js";
import { applyStockMovement, reserveStock, releaseStock, listStock, getSummary as stockSummary } from "./services/inventory.service.js";

// Inventory & Stock: /api/inventory (shop + pack size ka stock, itihaas, min level, settings).
// Purchases/orders module: applyStockMovement (kharid +, bikri -), reserveStock / releaseStock (order).
// Band: .env mein FEATURE_INVENTORY=false
// Reports: listStock (low / out list), stockSummary (ginti) - stock ka hisaab ek hi jagah
export { StockItem, StockMovement, InventorySetting, applyStockMovement, reserveStock, releaseStock, listStock, stockSummary };

export default {
  name: "inventory",
  basePath: "inventory",
  router,
  alwaysEnabled: false,
};
