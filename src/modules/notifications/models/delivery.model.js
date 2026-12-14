import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import { User } from "../../authentication/models/index.js";
import Notification from "./notification.model.js";
import { DELIVERY_STATUSES } from "../config/notification.options.js";

// Bahar ka sandesh (outbox): ek suchna x ek raasta (EMAIL / SMS / WHATSAPP).
// Pehle row (QUEUED, transaction ke andar) -> transaction pakki hone ke BAAD provider -> SENT / FAILED.
// Fail -> nextAttemptAt par dobara (retry sweep), maxAttempts tak; phir FAILED (admin haath se dobara bhej sakta hai).
//   sensitive (OTP): body save nahi hota, recipient chhupa (masked); dobara nahi bhejte.
//   dedupeKey unique: ek suchna ka ek raasta ek hi baar.
const NotificationDelivery = sequelize.define(
  "NotificationDelivery",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    notificationId: { type: DataTypes.INTEGER },
    userId: { type: DataTypes.INTEGER },
    shopId: { type: DataTypes.INTEGER },
    event: { type: DataTypes.STRING(60), allowNull: false },
    category: { type: DataTypes.STRING(20) },
    channel: { type: DataTypes.STRING(12), allowNull: false },
    locale: { type: DataTypes.STRING(5) },
    recipient: { type: DataTypes.STRING(254), allowNull: false },
    subject: { type: DataTypes.STRING(200) },
    body: { type: DataTypes.TEXT },
    link: { type: DataTypes.STRING(300) },
    sensitive: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    status: { type: DataTypes.ENUM(...DELIVERY_STATUSES), allowNull: false, defaultValue: "QUEUED" },
    provider: { type: DataTypes.STRING(30) },
    providerMessageId: { type: DataTypes.STRING(120) },
    attempts: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    maxAttempts: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 4 },
    nextAttemptAt: { type: DataTypes.DATE },
    lastError: { type: DataTypes.STRING(500) },
    sentAt: { type: DataTypes.DATE },
    deliveredAt: { type: DataTypes.DATE },
    dedupeKey: { type: DataTypes.STRING(170) },
  },
  {
    tableName: "notification_deliveries",
    underscored: true,
    indexes: [
      { fields: ["status", "next_attempt_at"] },
      { fields: ["user_id", "created_at"] },
      { fields: ["shop_id", "created_at"] },
      { fields: ["provider", "provider_message_id"] },
      { unique: true, fields: ["dedupe_key"] },
    ],
  }
);

NotificationDelivery.belongsTo(Notification, { foreignKey: "notificationId", as: "notification", onDelete: "CASCADE" });
Notification.hasMany(NotificationDelivery, { foreignKey: "notificationId", as: "deliveries" });
NotificationDelivery.belongsTo(User, { foreignKey: "userId", as: "user", onDelete: "CASCADE" });

export default NotificationDelivery;
