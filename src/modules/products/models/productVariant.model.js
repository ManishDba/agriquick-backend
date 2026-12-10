import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import Product from "./product.model.js";
import { PRODUCT_STATUSES } from "../config/product.options.js";

// Pack size / variant: "Urea 45 kg", "Urea 5 kg". SKU, barcode, daam yahin.
// shopId product jaisa (SKU/barcode ki shop-wise jaanch tez).
const ProductVariant = sequelize.define(
  "ProductVariant",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    productId: { type: DataTypes.INTEGER, allowNull: false },
    shopId: { type: DataTypes.INTEGER, allowNull: true },
    name: { type: DataTypes.STRING(60) }, // khaali -> "45 kg" (packSize + unit)
    packSize: { type: DataTypes.DECIMAL(12, 3), allowNull: false },
    sku: { type: DataTypes.STRING(50), allowNull: false },
    barcode: { type: DataTypes.STRING(64) },
    purchasePrice: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
    sellingPrice: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
    status: { type: DataTypes.ENUM(...PRODUCT_STATUSES), allowNull: false, defaultValue: "active" },
    sortOrder: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  },
  {
    tableName: "product_variants",
    underscored: true,
    indexes: [{ fields: ["product_id"] }, { fields: ["sku"] }, { fields: ["barcode"] }, { fields: ["shop_id"] }],
  }
);

ProductVariant.belongsTo(Product, { foreignKey: "productId", as: "product", onDelete: "CASCADE" });
Product.hasMany(ProductVariant, { foreignKey: "productId", as: "variants" });

export default ProductVariant;
