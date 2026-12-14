import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import Shop from "../../shops/models/shop.model.js";

// Har shop + financial year ka aakhri invoice number (row lock se kram, beech mein khaali number nahi).
const InvoiceCounter = sequelize.define(
  "InvoiceCounter",
  {
    shopId: { type: DataTypes.INTEGER, primaryKey: true },
    financialYear: { type: DataTypes.STRING(7), primaryKey: true },
    lastNumber: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  },
  { tableName: "invoice_counters", underscored: true }
);

InvoiceCounter.belongsTo(Shop, { foreignKey: "shopId", as: "shop", onDelete: "RESTRICT" });

export default InvoiceCounter;
