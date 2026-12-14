import router from "./routes/invoice.routes.js";
import { Invoice, InvoiceItem, InvoiceCounter } from "./models/index.js";
import { createInvoiceForOrder, voidInvoiceForOrder } from "./services/invoice.service.js";
import { onOrderStatusChange } from "../orders/index.js";
import { isFeatureEnabled } from "../../config/features.js";

// Billing & Invoice: /api/invoices (GST tax invoice, CGST/SGST/IGST, PDF).
// Order CONFIRMED -> invoice apne aap (usi transaction mein); order CANCELLED -> invoice void.
// Band: .env mein FEATURE_INVOICES=false (tab orders bina bill ke chalte hain)
onOrderStatusChange(async ({ order, to }, { transaction }) => {
  if (!isFeatureEnabled("invoices")) return;
  if (to === "CONFIRMED") await createInvoiceForOrder(order.id, { transaction });
  if (to === "CANCELLED") await voidInvoiceForOrder(order.id, order.cancelReason, { transaction });
});

export { Invoice, InvoiceItem, InvoiceCounter };

export default {
  name: "invoices",
  basePath: "invoices",
  router,
  alwaysEnabled: false,
};
