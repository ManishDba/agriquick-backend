import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import ProductVariant from "./productVariant.model.js";
import Shop from "../../shops/models/shop.model.js";

// Global product ke variant ka kisi shop ka apna daam (SHOP_ADMIN set karta hai).
// Na ho to global (catalog) daam chalta hai. isAvailable false = "hamari shop mein nahi bikta".
const VariantShopPrice = sequelize.define(
  "VariantShopPrice",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    variantId: { type: DataTypes.INTEGER, allowNull: false },
    shopId: { type: DataTypes.INTEGER, allowNull: false },
    purchasePrice: { type: DataTypes.DECIMAL(12, 2) }, // khaali -> global wala
    sellingPrice: { type: DataTypes.DECIMAL(12, 2) }, // khaali -> global wala
    mrp: { type: DataTypes.DECIMAL(12, 2) }, // khaali -> global wala
    // Global product par shop ka scan kiya barcode (catalog mein barcode na ho ya packet par doosra ho)
    barcode: { type: DataTypes.STRING(64) },
    isAvailable: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  },
  {
    tableName: "variant_shop_prices",
    underscored: true,
    indexes: [{ unique: true, fields: ["variant_id", "shop_id"] }, { fields: ["shop_id", "barcode"] }],
  }
);

VariantShopPrice.belongsTo(ProductVariant, { foreignKey: "variantId", as: "variant", onDelete: "CASCADE" });
ProductVariant.hasMany(VariantShopPrice, { foreignKey: "variantId", as: "shopPrices" });
VariantShopPrice.belongsTo(Shop, { foreignKey: "shopId", as: "shop", onDelete: "CASCADE" });

export default VariantShopPrice;
