import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";

// Permission key format: "<resource>.<action>"  (jaise product.create)
const Permission = sequelize.define(
  "Permission",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    key: { type: DataTypes.STRING(100), allowNull: false, unique: true },
    description: { type: DataTypes.STRING(255) },
    group: { type: DataTypes.STRING(50) }, // admin UI mein grouping ke liye
    // Code jin permissions par chalta hai (seed wali) wo delete nahi ho sakti
    isSystem: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  },
  { tableName: "permissions", underscored: true }
);

export default Permission;
