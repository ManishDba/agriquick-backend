import router from "./routes/khata.routes.js";
import { KhataAccount, KhataEntry } from "./models/index.js";
import { recordFromPayment, loadAccountViews, canCreditOrder } from "./services/khata.service.js";
import { handleKhataGatewayEvent } from "./services/khataOnline.service.js";
import { onPaymentSuccess, onGatewayEvent } from "../payments/index.js";
import { isFeatureEnabled } from "../../config/features.js";

// Khata / Udhar: /api/khata (shop-wise customer khata, ledger, due/overdue, statement PDF).
// Order par UDHAAR payment (payments module) -> udhar entry apne aap (usi transaction mein); refund -> wapas.
// Balance kahin save nahi: entries se. Band: FEATURE_KHATA=false
onPaymentSuccess(async (payload, options) => {
  if (isFeatureEnabled("khata")) await recordFromPayment(payload, options);
});

// Grahak ne khata online chukaya: gateway ka webhook payments module ke raaste
onGatewayEvent(handleKhataGatewayEvent);

// Dues / reminders: loadAccountViews(where) -> khate + balance (FIFO due/overdue)
// Returns: canCreditOrder(order) -> wapsi ka paisa khate mein jama ho sakta hai?
export { KhataAccount, KhataEntry, loadAccountViews, canCreditOrder };

export default {
  name: "khata",
  basePath: "khata",
  router,
  alwaysEnabled: false,
};
