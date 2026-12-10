import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import Supplier from "./supplier.model.js";

// Supplier ka khata (ledger): kharid aur payment ka poora hisaab.
//   purchase   -> baaki badhta hai (maal aaya)
//   payment    -> baaki ghatta hai (shop ne paisa diya)
//   return     -> baaki ghatta hai (maal wapas gaya)
//   adjustment -> + ya - (galti sudhaar, discount...)
// Outstanding = openingBalance + purchase - payment - return + adjustment
// Purchases/payments module aage isme entry daalega (recordSupplierTransaction), reference ke saath.
export const TRANSACTION_TYPES = ["purchase", "payment", "return", "adjustment"];

const SupplierTransaction = sequelize.define(
  "SupplierTransaction",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    supplierId: { type: DataTypes.INTEGER, allowNull: false },
    shopId: { type: DataTypes.INTEGER, allowNull: false }, // filter/report tez (supplier ki shop)
    type: { type: DataTypes.ENUM(...TRANSACTION_TYPES), allowNull: false },
    // purchase/payment/return hamesha > 0; adjustment + ya -
    amount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    entryDate: { type: DataTypes.DATEONLY, allowNull: false },
    // Kahan se aayi entry: jaise referenceType "purchase_order", referenceId 12, referenceNo "PO-0012"
    referenceType: { type: DataTypes.STRING(50) },
    referenceId: { type: DataTypes.INTEGER },
    referenceNo: { type: DataTypes.STRING(50) },
    note: { type: DataTypes.STRING(500) },
    createdBy: { type: DataTypes.INTEGER },
  },
  {
    tableName: "supplier_transactions",
    underscored: true,
    indexes: [{ fields: ["supplier_id", "entry_date"] }, { fields: ["shop_id"] }, { fields: ["reference_type", "reference_id"] }],
  }
);

SupplierTransaction.belongsTo(Supplier, { foreignKey: "supplierId", as: "supplier", onDelete: "RESTRICT" });
Supplier.hasMany(SupplierTransaction, { foreignKey: "supplierId", as: "transactions" });

export default SupplierTransaction;
