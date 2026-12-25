import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import KhataAccount from "./khataAccount.model.js";
import KhataEntry from "./khataEntry.model.js";
import { User } from "../../authentication/models/index.js";

// Grahak ne khate ka baaki online chukaya: gateway ki koshish. Paisa pakka hone par hi khata entry banti hai (entryId).
// Order ke payments (payments table) se alag: khate ka paisa kisi ek order ka nahi hota.
// Card / UPI ki jaankari kabhi nahi: sirf gateway ke IDs.
const KhataOnlinePayment = sequelize.define(
  "KhataOnlinePayment",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    accountId: { type: DataTypes.INTEGER, allowNull: false },
    shopId: { type: DataTypes.INTEGER, allowNull: false },
    customerId: { type: DataTypes.INTEGER, allowNull: false },
    amount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    status: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "PENDING" }, // PENDING | SUCCESS | FAILED
    gateway: { type: DataTypes.STRING(20), allowNull: false },
    gatewayOrderId: { type: DataTypes.STRING(100) },
    gatewayPaymentId: { type: DataTypes.STRING(100) },
    failureReason: { type: DataTypes.STRING(500) },
    entryId: { type: DataTypes.INTEGER },
    completedAt: { type: DataTypes.DATE },
  },
  {
    tableName: "khata_online_payments",
    underscored: true,
    indexes: [{ unique: true, fields: ["gateway_order_id"] }, { unique: true, fields: ["gateway_payment_id"] }, { fields: ["account_id", "created_at"] }],
  }
);

KhataOnlinePayment.belongsTo(KhataAccount, { foreignKey: "accountId", as: "account", onDelete: "RESTRICT" });
KhataOnlinePayment.belongsTo(KhataEntry, { foreignKey: "entryId", as: "entry", onDelete: "RESTRICT" });
KhataOnlinePayment.belongsTo(User, { foreignKey: "customerId", as: "customer", onDelete: "RESTRICT" });

export default KhataOnlinePayment;
