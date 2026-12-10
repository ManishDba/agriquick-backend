import router from "./routes/purchase.routes.js";
import { PurchaseOrder, PurchaseOrderItem, PurchaseReceipt, PurchaseReceiptItem, PurchasePayment } from "./models/index.js";

// Stock Purchase & Receiving: /api/purchases
// Stock sirf receive par (inventory.applyStockMovement), supplier khata kharid/payment par.
// Band: .env mein FEATURE_PURCHASES=false
export { PurchaseOrder, PurchaseOrderItem, PurchaseReceipt, PurchaseReceiptItem, PurchasePayment };

export default {
  name: "purchases",
  basePath: "purchases",
  router,
  alwaysEnabled: false,
};
