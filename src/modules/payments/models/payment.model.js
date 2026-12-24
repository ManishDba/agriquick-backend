import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import Shop from "../../shops/models/shop.model.js";
import { User } from "../../authentication/models/index.js";
import { Order } from "../../orders/models/index.js";
import { PAYMENT_METHODS, RECORD_TYPES, RECORD_STATUSES } from "../config/payment.options.js";

// Order ke against har paisa: payment (aaya) ya refund (wapas). Ek order ke kai records.
// Card number / CVV / UPI PIN jaisa kuch kabhi nahi: card gateway ke page par bharta hai,
// yahan sirf gateway ke IDs (order_xxx, pay_xxx, rfnd_xxx).
// Duplicate se bachav (unique):
//   number                          -> PAY-00012 / RFD-00003 (receipt)
//   type + method + transactionId   -> wahi UPI ref / gateway payment do baar nahi
//   gatewayOrderId                  -> ek gateway order = ek record
//   orderId + requestId             -> wahi form dobara submit = wahi record
const Payment = sequelize.define(
  "Payment",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    number: { type: DataTypes.STRING(20), allowNull: false },
    type: { type: DataTypes.ENUM(...RECORD_TYPES), allowNull: false, defaultValue: "payment" },
    orderId: { type: DataTypes.INTEGER, allowNull: false },
    shopId: { type: DataTypes.INTEGER, allowNull: false },
    customerId: { type: DataTypes.INTEGER }, // khaali: counter ka grahak bina app account
    method: { type: DataTypes.ENUM(...PAYMENT_METHODS), allowNull: false },
    amount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    status: { type: DataTypes.ENUM(...RECORD_STATUSES), allowNull: false, defaultValue: "PENDING" },
    transactionId: { type: DataTypes.STRING(100) }, // UPI ref / slip / UTR / gateway pay_ / rfnd_
    paymentDate: { type: DataTypes.DATEONLY, allowNull: false },
    // Kis khate mein aaya (UPI ID / bank / cash counter) - null: online gateway / udhaar / purana record
    accountId: { type: DataTypes.INTEGER },
    gateway: { type: DataTypes.STRING(20) }, // razorpay / mock (sirf ONLINE)
    gatewayOrderId: { type: DataTypes.STRING(100) },
    refundOfId: { type: DataTypes.INTEGER }, // refund kis payment ka
    salesReturnId: { type: DataTypes.INTEGER }, // refund kis maal wapsi ka (returns module jodta hai)
    failureReason: { type: DataTypes.STRING(500) },
    note: { type: DataTypes.STRING(500) },
    requestId: { type: DataTypes.STRING(64) },
    recordedBy: { type: DataTypes.INTEGER },
    completedAt: { type: DataTypes.DATE },
  },
  {
    tableName: "payments",
    underscored: true,
    indexes: [
      { unique: true, fields: ["number"] },
      { unique: true, fields: ["type", "method", "transaction_id"] },
      { unique: true, fields: ["gateway_order_id"] },
      { unique: true, fields: ["order_id", "request_id"] },
      { fields: ["order_id"] },
      { fields: ["sales_return_id"] },
      { fields: ["shop_id", "created_at"] },
      { fields: ["customer_id", "created_at"] },
    ],
  }
);

// RESTRICT: paise ka hisaab chupchap na mite
Payment.belongsTo(Order, { foreignKey: "orderId", as: "order", onDelete: "RESTRICT" });
Order.hasMany(Payment, { foreignKey: "orderId", as: "payments" });
Payment.belongsTo(Shop, { foreignKey: "shopId", as: "shop", onDelete: "RESTRICT" });
Payment.belongsTo(User, { foreignKey: "customerId", as: "customer", onDelete: "RESTRICT" });
Payment.belongsTo(User, { foreignKey: "recordedBy", as: "recorder", onDelete: "SET NULL" });
Payment.belongsTo(Payment, { foreignKey: "refundOfId", as: "refundOf", onDelete: "RESTRICT" });
Payment.hasMany(Payment, { foreignKey: "refundOfId", as: "refunds" });

export default Payment;
