import router from "./routes/inventory.routes.js";
import { StockItem, StockBatch, StockMovement, InventorySetting } from "./models/index.js";
import { applyStockMovement, reserveStock, releaseStock, returnReferenceStock, lockStockForSale, readStockForSale, listStock, getSummary as stockSummary } from "./services/inventory.service.js";
import { runExpirySweep } from "./services/batch.service.js";
import { onBatchesExpiring } from "./services/batchEvents.js";
import { planRemoval, isExpired } from "./services/batchMath.js";
import { readBatch } from "./validations/inventory.validation.js";
import { expiredQtySql } from "./config/batch.sql.js";

// Inventory & Stock: /api/inventory (shop + pack size ka stock, batches + expiry, itihaas, min level, settings).
// Purchases/orders module: applyStockMovement (kharid +, bikri - FEFO), reserveStock / releaseStock (order),
//   returnReferenceStock (nikla maal wapas usi batch mein).
// POS module: lockStockForSale / readStockForSale + planRemoval (kaunsa batch, kis daam par).
// Notifications: onBatchesExpiring (30 / 15 / 7 din / khatam).
// Band: .env mein FEATURE_INVENTORY=false.  Expiry suchna band: EXPIRY_ALERTS=off
// Reports: listStock (low / out list), stockSummary (ginti) - stock ka hisaab ek hi jagah
export {
  StockItem,
  StockBatch,
  StockMovement,
  InventorySetting,
  applyStockMovement,
  reserveStock,
  releaseStock,
  returnReferenceStock,
  lockStockForSale,
  readStockForSale,
  planRemoval,
  isExpired,
  readBatch,
  expiredQtySql,
  listStock,
  stockSummary,
  runExpirySweep,
  onBatchesExpiring,
};

let timer = null;

export default {
  name: "inventory",
  basePath: "inventory",
  router,
  alwaysEnabled: false,
  /** Server chalu: 1 minute baad, phir har ghante expiry jaanch (suchna har seema par ek hi baar) */
  start: () => {
    if (timer || (process.env.EXPIRY_ALERTS || "").toLowerCase() === "off") return;
    const sweep = () => runExpirySweep().catch((err) => console.error("[inventory] expiry sweep failed:", err.message));
    setTimeout(sweep, 60_000).unref();
    timer = setInterval(sweep, 60 * 60_000);
    timer.unref();
  },
};
