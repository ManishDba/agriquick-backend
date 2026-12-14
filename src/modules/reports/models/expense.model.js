import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import { User } from "../../authentication/models/index.js";
import { Shop } from "../../shops/index.js";
import { EXPENSE_CATEGORIES, EXPENSE_METHODS } from "../config/report.options.js";

// Shop ke kharche (kiraya, tankhwah, bijli, bhaada...) - profit & loss mein ghatte hain.
// Mitana = soft delete (deletedAt): report se bahar, itihaas bacha.
const Expense = sequelize.define(
  "Expense",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    shopId: { type: DataTypes.INTEGER, allowNull: false },
    expenseDate: { type: DataTypes.DATEONLY, allowNull: false },
    category: { type: DataTypes.ENUM(...EXPENSE_CATEGORIES), allowNull: false },
    amount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    method: { type: DataTypes.ENUM(...EXPENSE_METHODS), allowNull: false, defaultValue: "CASH" },
    description: { type: DataTypes.STRING(200), allowNull: false },
    reference: { type: DataTypes.STRING(100) },
    note: { type: DataTypes.STRING(500) },
    createdBy: { type: DataTypes.INTEGER },
    updatedBy: { type: DataTypes.INTEGER },
  },
  { tableName: "expenses", underscored: true, paranoid: true, indexes: [{ fields: ["shop_id", "expense_date"] }, { fields: ["shop_id", "category"] }] }
);

Expense.belongsTo(Shop, { foreignKey: "shopId", as: "shop", onDelete: "CASCADE" });
Expense.belongsTo(User, { foreignKey: "createdBy", as: "creator", onDelete: "SET NULL" });

export default Expense;
