import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import Product from "./product.model.js";

// Product ki tasveeren (LIMITS.images tak). sortOrder 0 = mukhya (list/card par dikhti hai).
const ProductImage = sequelize.define(
  "ProductImage",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    productId: { type: DataTypes.INTEGER, allowNull: false },
    url: { type: DataTypes.STRING(500), allowNull: false },
    imageKey: { type: DataTypes.STRING(255) }, // storage mein file (hatane ke liye)
    sortOrder: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    // Tasveer kahan se aur kis license par (asli catalog: licensed ya saaf placeholder)
    altText: { type: DataTypes.STRING(200) },
    source: { type: DataTypes.STRING(500) },
    license: { type: DataTypes.STRING(200) },
    attribution: { type: DataTypes.STRING(300) },
  },
  { tableName: "product_images", underscored: true, indexes: [{ fields: ["product_id"] }] }
);

ProductImage.belongsTo(Product, { foreignKey: "productId", as: "product", onDelete: "CASCADE" });
Product.hasMany(ProductImage, { foreignKey: "productId", as: "images" });

export default ProductImage;
