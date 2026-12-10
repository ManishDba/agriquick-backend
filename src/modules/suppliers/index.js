import router from "./routes/supplier.routes.js";
import Supplier from "./models/supplier.model.js";
import SupplierTransaction from "./models/supplierTransaction.model.js";
import { recordSupplierTransaction } from "./services/supplier.service.js";

// Supplier Management: /api/suppliers (shop ke suppliers + unka khata/ledger).
// Purchases/payments module aage recordSupplierTransaction() se kharid/payment darj karega.
// Band: .env mein FEATURE_SUPPLIERS=false
export { Supplier, SupplierTransaction, recordSupplierTransaction };

export default {
  name: "suppliers",
  basePath: "suppliers",
  router,
  alwaysEnabled: false,
};
