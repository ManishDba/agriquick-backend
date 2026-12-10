import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import { User } from "../../authentication/models/index.js";
import Shop from "../../shops/models/shop.model.js";
import { Product, ProductVariant } from "../../products/models/index.js";

// Customer ki cart: har (user + shop) ki alag. Ek row = ek pack size (variant) + maatra.
// Daam yahan pakka nahi: cart hamesha aaj ka shop daam dikhati hai. addedPrice sirf
// "daam badla" batane ke liye (jis daam par jodi thi).
// CASCADE: cart kachcha data hai; product/pack hatne par line bhi hat jaye (order history alag rahegi).
const CartItem = sequelize.define(
  "CartItem",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    userId: { type: DataTypes.INTEGER, allowNull: false },
    shopId: { type: DataTypes.INTEGER, allowNull: false },
    productId: { type: DataTypes.INTEGER, allowNull: false },
    variantId: { type: DataTypes.INTEGER, allowNull: false },
    quantity: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    addedPrice: { type: DataTypes.DECIMAL(12, 2) },
  },
  {
    tableName: "cart_items",
    underscored: true,
    indexes: [{ unique: true, fields: ["user_id", "shop_id", "variant_id"] }],
  }
);

CartItem.belongsTo(User, { foreignKey: "userId", as: "user", onDelete: "CASCADE" });
CartItem.belongsTo(Shop, { foreignKey: "shopId", as: "shop", onDelete: "CASCADE" });
CartItem.belongsTo(Product, { foreignKey: "productId", as: "product", onDelete: "CASCADE" });
CartItem.belongsTo(ProductVariant, { foreignKey: "variantId", as: "variant", onDelete: "CASCADE" });

export default CartItem;
