import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import Shop from "../../shops/models/shop.model.js";

// Har shop ki stock settings. Row na ho to default (minus stock nahi, min level 0).
const InventorySetting = sequelize.define(
  "InventorySetting",
  {
    shopId: { type: DataTypes.INTEGER, primaryKey: true },
    // true: stock 0 se neeche ja sakta hai (bikri pehle, maal baad mein darj)
    allowNegativeStock: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    // Jis pack ka apna min level nahi, uske liye low stock ki seema
    defaultMinStock: { type: DataTypes.DECIMAL(14, 3), allowNull: false, defaultValue: 0 },
  },
  { tableName: "inventory_settings", underscored: true }
);

InventorySetting.belongsTo(Shop, { foreignKey: "shopId", as: "shop", onDelete: "CASCADE" });

export default InventorySetting;
