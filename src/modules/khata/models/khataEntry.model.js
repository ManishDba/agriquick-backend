import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import KhataAccount from "./khataAccount.model.js";
import { User } from "../../authentication/models/index.js";
import { Order } from "../../orders/models/index.js";
import { Payment } from "../../payments/models/index.js";
import { ENTRY_KINDS, ENTRY_TYPES, ENTRY_METHODS } from "../config/khata.options.js";

// Khata ki ek entry (ledger line). Kabhi badli / mitayi nahi jati: galti = ulti entry (reversal).
//   sourceKey unique -> wahi entry do baar nahi:
//     "payment:12"  (payments module ka UDHAAR payment / refund)
//     "req:<id>"    (form ka requestId: dobara submit)
//     "reverse:34"  (entry 34 ki ulti, ek hi baar)
//     "online:7"    (grahak ne online chukaya: khata_online_payments 7)
//     "opening:5"   (account 5 ka purana baaki)
const KhataEntry = sequelize.define(
  "KhataEntry",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    accountId: { type: DataTypes.INTEGER, allowNull: false },
    shopId: { type: DataTypes.INTEGER, allowNull: false },
    entryDate: { type: DataTypes.DATEONLY, allowNull: false },
    type: { type: DataTypes.ENUM(...ENTRY_TYPES), allowNull: false },
    kind: { type: DataTypes.ENUM(...ENTRY_KINDS), allowNull: false },
    amount: { type: DataTypes.DECIMAL(14, 2), allowNull: false }, // hamesha > 0 (type se + / -)
    dueDate: { type: DataTypes.DATEONLY }, // sirf debit: kab tak chukana
    method: { type: DataTypes.ENUM(...ENTRY_METHODS) }, // sirf payment
    transactionId: { type: DataTypes.STRING(100) },
    description: { type: DataTypes.STRING(200), allowNull: false },
    note: { type: DataTypes.STRING(500) },
    orderId: { type: DataTypes.INTEGER },
    paymentId: { type: DataTypes.INTEGER },
    reversalOfId: { type: DataTypes.INTEGER },
    sourceKey: { type: DataTypes.STRING(100), allowNull: false },
    createdBy: { type: DataTypes.INTEGER },
  },
  {
    tableName: "khata_entries",
    underscored: true,
    updatedAt: false,
    indexes: [
      { unique: true, fields: ["source_key"] },
      { unique: true, fields: ["reversal_of_id"] },
      { fields: ["account_id", "entry_date"] },
      { fields: ["shop_id", "entry_date"] },
    ],
  }
);

// RESTRICT: hisaab chupchap na mite
KhataEntry.belongsTo(KhataAccount, { foreignKey: "accountId", as: "account", onDelete: "RESTRICT" });
KhataAccount.hasMany(KhataEntry, { foreignKey: "accountId", as: "entries" });
KhataEntry.belongsTo(Order, { foreignKey: "orderId", as: "order", onDelete: "RESTRICT" });
KhataEntry.belongsTo(Payment, { foreignKey: "paymentId", as: "payment", onDelete: "RESTRICT" });
KhataEntry.belongsTo(KhataEntry, { foreignKey: "reversalOfId", as: "reversalOf", onDelete: "RESTRICT" });
KhataEntry.belongsTo(User, { foreignKey: "createdBy", as: "creator", onDelete: "SET NULL" });

export default KhataEntry;
