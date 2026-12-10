import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";

// Platform-level settings (key -> JSON). Jaise "theme.platform".
// Naya setting = nayi key; table badalni nahi padti.
// Shop ki theme shops.branding mein rehti hai (har shop ki apni).
const AppSetting = sequelize.define(
  "AppSetting",
  {
    key: { type: DataTypes.STRING(100), primaryKey: true },
    value: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} },
    updatedBy: { type: DataTypes.INTEGER, allowNull: true },
  },
  { tableName: "app_settings", underscored: true }
);

export default AppSetting;
