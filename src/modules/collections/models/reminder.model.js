import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import Shop from "../../shops/models/shop.model.js";
import { User } from "../../authentication/models/index.js";
import { KhataAccount } from "../../khata/models/index.js";
import { CHANNELS, REMINDER_STATUSES, REMINDER_REASONS } from "../config/collections.options.js";

// Bheja gaya har reminder (itihaas + delivery ki haalat). Paisa / ledger yahan nahi: sirf sandesh.
//   dedupeKey unique -> wahi reminder do baar nahi:
//     manual:<account>:<channel>:<din>            (haath se: din mein ek)
//     due:<account>:<dueDate>:<channel>           (due se pehle: har due date par ek)
//     overdue:<account>:<since>:<period>:<channel> (overdue: har N din ek)
// Bhejne se PEHLE row (QUEUED) banti hai: ek saath do sweep / do click -> doosra unique par ruk jata hai.
const Reminder = sequelize.define(
  "Reminder",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    shopId: { type: DataTypes.INTEGER, allowNull: false },
    accountId: { type: DataTypes.INTEGER, allowNull: false },
    customerId: { type: DataTypes.INTEGER }, // khata app customer se juda ho to (customer apne reminder dekhe)
    channel: { type: DataTypes.ENUM(...CHANNELS), allowNull: false },
    reason: { type: DataTypes.ENUM(...REMINDER_REASONS), allowNull: false },
    recipient: { type: DataTypes.STRING(255), allowNull: false },
    message: { type: DataTypes.TEXT, allowNull: false },
    amount: { type: DataTypes.DECIMAL(14, 2), allowNull: false }, // bhejte waqt baaki
    overdueAmount: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
    dueDate: { type: DataTypes.DATEONLY },
    status: { type: DataTypes.ENUM(...REMINDER_STATUSES), allowNull: false, defaultValue: "QUEUED" },
    provider: { type: DataTypes.STRING(20) }, // console / smtp / twilio
    providerMessageId: { type: DataTypes.STRING(100) },
    error: { type: DataTypes.STRING(500) },
    dedupeKey: { type: DataTypes.STRING(150), allowNull: false },
    sentBy: { type: DataTypes.INTEGER }, // null = apne aap (scheduler)
    sentAt: { type: DataTypes.DATE },
    deliveredAt: { type: DataTypes.DATE },
  },
  {
    tableName: "reminders",
    underscored: true,
    indexes: [
      { unique: true, fields: ["dedupe_key"] },
      { fields: ["shop_id", "created_at"] },
      { fields: ["account_id", "created_at"] },
      { fields: ["provider", "provider_message_id"] },
    ],
  }
);

Reminder.belongsTo(Shop, { foreignKey: "shopId", as: "shop", onDelete: "RESTRICT" });
Reminder.belongsTo(KhataAccount, { foreignKey: "accountId", as: "account", onDelete: "RESTRICT" });
Reminder.belongsTo(User, { foreignKey: "sentBy", as: "sender", onDelete: "SET NULL" });

export default Reminder;
