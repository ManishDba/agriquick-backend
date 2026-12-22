import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";

// Gateway webhook ka har event (Razorpay: x-razorpay-event-id). Kaam:
//   - ek event ek hi baar chale (gateway + eventId unique) - dobara aaye to "duplicate", kuch nahi badalta
//   - payment ka webhook itihaas (kab kya aaya, kya hua) - payment_id / gateway ids se
// Payload / secret yahan nahi rakhte - sirf pehchaan aur nateeja.
export const WEBHOOK_EVENT_STATUSES = ["RECEIVED", "PROCESSED", "IGNORED", "FAILED"];

const PaymentWebhookEvent = sequelize.define(
  "PaymentWebhookEvent",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    gateway: { type: DataTypes.STRING(20), allowNull: false },
    eventId: { type: DataTypes.STRING(120), allowNull: false }, // header ya (na ho to) body ka sha256
    eventType: { type: DataTypes.STRING(60), allowNull: false }, // payment.captured ...
    gatewayPaymentId: { type: DataTypes.STRING(100) }, // pay_...
    gatewayOrderId: { type: DataTypes.STRING(100) }, // order_...
    gatewayRefundId: { type: DataTypes.STRING(100) }, // rfnd_...
    paymentId: { type: DataTypes.INTEGER }, // hamara payments.id (mila to)
    shopId: { type: DataTypes.INTEGER }, // kis shop ke secret se signature mila (platform .env = null)
    status: { type: DataTypes.ENUM(...WEBHOOK_EVENT_STATUSES), allowNull: false, defaultValue: "RECEIVED" },
    result: { type: DataTypes.STRING(60) }, // jaise payment.success / record_not_found / shop_mismatch
    error: { type: DataTypes.STRING(300) }, // sirf saaf sandesh (secret / payload kabhi nahi)
    attempts: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    processedAt: { type: DataTypes.DATE },
  },
  {
    tableName: "payment_webhook_events",
    underscored: true,
    indexes: [
      { unique: true, fields: ["gateway", "event_id"] },
      { fields: ["payment_id"] },
      { fields: ["gateway_payment_id"] },
      { fields: ["status"] },
    ],
  }
);

export default PaymentWebhookEvent;
