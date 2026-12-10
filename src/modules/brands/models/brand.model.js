import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import Shop from "../../shops/models/shop.model.js";

// Brands (IFFCO, Bayer, Syngenta...). Categories jaise:
//   shopId null -> global (SUPER_ADMIN, sab shops ko dikhta hai)
//   shopId 5    -> sirf us shop ka (SHOP_ADMIN, jaise local brand)
const Brand = sequelize.define(
  "Brand",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    name: { type: DataTypes.STRING(100), allowNull: false },
    slug: { type: DataTypes.STRING(120), allowNull: false }, // shop ke andar unique
    description: { type: DataTypes.STRING(500) },
    logoUrl: { type: DataTypes.STRING(500) },
    logoKey: { type: DataTypes.STRING(255) }, // storage mein file (hatane ke liye)
    shopId: { type: DataTypes.INTEGER, allowNull: true },
    status: { type: DataTypes.ENUM("active", "inactive"), allowNull: false, defaultValue: "active" },
  },
  {
    tableName: "brands",
    underscored: true,
    indexes: [{ fields: ["shop_id"] }, { fields: ["status"] }],
  }
);

// RESTRICT: shop delete ho to uske brand chupchap global na ban jayen
Brand.belongsTo(Shop, { foreignKey: "shopId", as: "shop", onDelete: "RESTRICT" });

export default Brand;
