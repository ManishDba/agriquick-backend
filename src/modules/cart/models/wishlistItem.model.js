import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import { User } from "../../authentication/models/index.js";
import Shop from "../../shops/models/shop.model.js";
import { Product } from "../../products/models/index.js";

// Customer ki wishlist: product (pack nahi), har shop ki alag (daam/stock shop ke hisaab se dikhe).
const WishlistItem = sequelize.define(
  "WishlistItem",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    userId: { type: DataTypes.INTEGER, allowNull: false },
    shopId: { type: DataTypes.INTEGER, allowNull: false },
    productId: { type: DataTypes.INTEGER, allowNull: false },
  },
  {
    tableName: "wishlist_items",
    underscored: true,
    indexes: [{ unique: true, fields: ["user_id", "shop_id", "product_id"] }],
  }
);

WishlistItem.belongsTo(User, { foreignKey: "userId", as: "user", onDelete: "CASCADE" });
WishlistItem.belongsTo(Shop, { foreignKey: "shopId", as: "shop", onDelete: "CASCADE" });
WishlistItem.belongsTo(Product, { foreignKey: "productId", as: "product", onDelete: "CASCADE" });

export default WishlistItem;
