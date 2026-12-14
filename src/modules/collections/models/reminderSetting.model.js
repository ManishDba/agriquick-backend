import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import Shop from "../../shops/models/shop.model.js";
import { DEFAULT_SETTINGS } from "../config/collections.options.js";

// Har shop ki reminder settings (row na ho to DEFAULT_SETTINGS)
const ReminderSetting = sequelize.define(
  "ReminderSetting",
  {
    shopId: { type: DataTypes.INTEGER, primaryKey: true },
    channels: { type: DataTypes.JSONB, allowNull: false, defaultValue: DEFAULT_SETTINGS.channels },
    autoEnabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: DEFAULT_SETTINGS.autoEnabled },
    beforeDueDays: { type: DataTypes.INTEGER, allowNull: false, defaultValue: DEFAULT_SETTINGS.beforeDueDays },
    overdueEveryDays: { type: DataTypes.INTEGER, allowNull: false, defaultValue: DEFAULT_SETTINGS.overdueEveryDays },
    language: { type: DataTypes.STRING(2), allowNull: false, defaultValue: DEFAULT_SETTINGS.language },
    updatedBy: { type: DataTypes.INTEGER },
  },
  { tableName: "reminder_settings", underscored: true }
);

ReminderSetting.belongsTo(Shop, { foreignKey: "shopId", as: "shop", onDelete: "CASCADE" });

export default ReminderSetting;
