import router from "./routes/payment.routes.js";
import { Payment } from "./models/index.js";
import { refreshOrderPayment, recordPayment } from "./services/payment.service.js";
import { checkoutOptionsForShop, assertCheckoutMethod } from "./services/shopPaymentConfig.js";
import { returnSettlement, createReturnRefunds, sendReturnRefunds, confirmReturnRefunds, syncReturnRefunds } from "./services/returnRefunds.service.js";
import { listActiveAccounts } from "./services/paymentAccounts.service.js";
import { onPaymentSuccess, onPaymentCompleted } from "./services/paymentEvents.js";

// Payment Management: /api/payments (order ke kai payments, refunds, online gateway, receipts).
// Order ka paymentStatus / amountPaid sirf yahan badalta hai (refreshOrderPayment).
// Gateway: .env PAYMENT_GATEWAY (razorpay | mock | off). Band: FEATURE_PAYMENTS=false
// Khata jaise modules: onPaymentSuccess(listener) -> haath se darj payment / refund SUCCESS (usi transaction mein)
// Notifications jaise modules: onPaymentCompleted(listener) -> koi bhi payment / refund SUCCESS (online bhi)
// POS module: recordPayment (apni transaction mein), checkoutOptionsForShop / listActiveAccounts (counter ke tareeke)
// Returns module: returnSettlement (kitna wapas dena hai), createReturnRefunds (refund records), sendReturnRefunds / syncReturnRefunds (gateway),
//   confirmReturnRefunds (shop ne paisa de diya) - refund bina pakka hue SUCCESS nahi hota
export { returnSettlement, createReturnRefunds, sendReturnRefunds, confirmReturnRefunds, syncReturnRefunds };
export { Payment, refreshOrderPayment, recordPayment, checkoutOptionsForShop, assertCheckoutMethod, listActiveAccounts, onPaymentSuccess, onPaymentCompleted };

export default {
  name: "payments",
  basePath: "payments",
  router,
  alwaysEnabled: false,
};
