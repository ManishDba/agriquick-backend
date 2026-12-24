import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import Shop from "../../shops/models/shop.model.js";

// Shop maal wapsi leti / karti hai ya nahi (shop admin apni, super admin koi bhi shop). Row na ho = dono chalu.
const ShopReturnSetting = sequelize.define(
  "ShopReturnSetting",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    shopId: { type: DataTypes.INTEGER, allowNull: false },
    salesEnabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true }, // grahak se wapsi
    purchaseEnabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true }, // supplier ko wapsi
    updatedBy: { type: DataTypes.INTEGER },
  },
  { tableName: "shop_return_settings", underscored: true, indexes: [{ unique: true, fields: ["shop_id"] }] }
);
ShopReturnSetting.belongsTo(Shop, { foreignKey: "shopId", as: "shop", onDelete: "CASCADE" });

export default ShopReturnSetting;
