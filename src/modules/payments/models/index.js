import Payment from "./payment.model.js";
import ShopPaymentSetting from "./shopPaymentSetting.model.js";
import PaymentAccount from "./paymentAccount.model.js";
import PaymentWebhookEvent from "./paymentWebhookEvent.model.js";

// Bhugtan kis khate mein aaya (account-wise itihaas)
Payment.belongsTo(PaymentAccount, { foreignKey: "accountId", as: "account", onDelete: "SET NULL" });
PaymentAccount.hasMany(Payment, { foreignKey: "accountId", as: "payments" });

// Payment ka webhook itihaas (FK nahi: event pehle aa sakta hai, payment baad mein / kabhi nahi mile)
Payment.hasMany(PaymentWebhookEvent, { foreignKey: "paymentId", as: "webhookEvents", constraints: false });

export { Payment, ShopPaymentSetting, PaymentAccount, PaymentWebhookEvent };
