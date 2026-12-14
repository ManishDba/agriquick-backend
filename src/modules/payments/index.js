import router from "./routes/payment.routes.js";
import { Payment } from "./models/index.js";
import { refreshOrderPayment } from "./services/payment.service.js";
import { onPaymentSuccess } from "./services/paymentEvents.js";

// Payment Management: /api/payments (order ke kai payments, refunds, online gateway, receipts).
// Order ka paymentStatus / amountPaid sirf yahan badalta hai (refreshOrderPayment).
// Gateway: .env PAYMENT_GATEWAY (razorpay | mock | off). Band: FEATURE_PAYMENTS=false
// Khata jaise modules: onPaymentSuccess(listener) -> haath se darj payment / refund SUCCESS (usi transaction mein)
export { Payment, refreshOrderPayment, onPaymentSuccess };

export default {
  name: "payments",
  basePath: "payments",
  router,
  alwaysEnabled: false,
};
