import router from "./routes/payment.routes.js";
import { Payment } from "./models/index.js";
import { refreshOrderPayment } from "./services/payment.service.js";
import { onPaymentSuccess, onPaymentCompleted } from "./services/paymentEvents.js";

// Payment Management: /api/payments (order ke kai payments, refunds, online gateway, receipts).
// Order ka paymentStatus / amountPaid sirf yahan badalta hai (refreshOrderPayment).
// Gateway: .env PAYMENT_GATEWAY (razorpay | mock | off). Band: FEATURE_PAYMENTS=false
// Khata jaise modules: onPaymentSuccess(listener) -> haath se darj payment / refund SUCCESS (usi transaction mein)
// Notifications jaise modules: onPaymentCompleted(listener) -> koi bhi payment / refund SUCCESS (online bhi)
export { Payment, refreshOrderPayment, onPaymentSuccess, onPaymentCompleted };

export default {
  name: "payments",
  basePath: "payments",
  router,
  alwaysEnabled: false,
};
