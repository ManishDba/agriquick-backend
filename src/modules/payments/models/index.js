import Payment from "./payment.model.js";
import ShopPaymentSetting from "./shopPaymentSetting.model.js";
import PaymentAccount from "./paymentAccount.model.js";

// Bhugtan kis khate mein aaya (account-wise itihaas)
Payment.belongsTo(PaymentAccount, { foreignKey: "accountId", as: "account", onDelete: "SET NULL" });
PaymentAccount.hasMany(Payment, { foreignKey: "accountId", as: "payments" });

export { Payment, ShopPaymentSetting, PaymentAccount };
