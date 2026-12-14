import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import { User } from "../../authentication/models/index.js";
import { Shop } from "../../shops/index.js";
import { Product } from "../../products/index.js";
import { Order } from "../../orders/index.js";
import { REVIEW_STATUSES } from "../config/review.options.js";

// Customer ka review: ek order + ek product = ek review (unique). Sirf poore hue order par.
//   shopId: jis shop se khareeda (shop admin apni shop ke reviews dekhta / jawab deta hai)
//   status: PUBLISHED | HIDDEN (super admin; wajah + note), reply: shop ka jawab
const ProductReview = sequelize.define(
  "ProductReview",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    productId: { type: DataTypes.INTEGER, allowNull: false },
    shopId: { type: DataTypes.INTEGER, allowNull: false },
    customerId: { type: DataTypes.INTEGER, allowNull: false },
    orderId: { type: DataTypes.INTEGER, allowNull: false },
    variantName: { type: DataTypes.STRING(60) }, // kaunsa pack khareeda (dikhane ke liye)
    rating: { type: DataTypes.SMALLINT, allowNull: false },
    title: { type: DataTypes.STRING(120) },
    comment: { type: DataTypes.TEXT },
    status: { type: DataTypes.ENUM(...REVIEW_STATUSES), allowNull: false, defaultValue: "PUBLISHED" },
    hiddenReason: { type: DataTypes.STRING(30) },
    hiddenNote: { type: DataTypes.STRING(300) },
    hiddenBy: { type: DataTypes.INTEGER },
    hiddenAt: { type: DataTypes.DATE },
    reply: { type: DataTypes.TEXT },
    repliedBy: { type: DataTypes.INTEGER },
    repliedAt: { type: DataTypes.DATE },
    editedAt: { type: DataTypes.DATE },
  },
  {
    tableName: "product_reviews",
    underscored: true,
    indexes: [
      { unique: true, fields: ["order_id", "product_id"] }, // ek khareed = ek review
      { fields: ["product_id", "status", "created_at"] },
      { fields: ["shop_id", "created_at"] },
      { fields: ["customer_id", "created_at"] },
    ],
    validate: {
      ratingRange() {
        if (!(this.rating >= 1 && this.rating <= 5)) throw new Error("rating 1-5");
      },
    },
  }
);

ProductReview.belongsTo(Product, { foreignKey: "productId", as: "product", onDelete: "CASCADE" });
ProductReview.belongsTo(Shop, { foreignKey: "shopId", as: "shop", onDelete: "CASCADE" });
ProductReview.belongsTo(User, { foreignKey: "customerId", as: "customer", onDelete: "CASCADE" });
ProductReview.belongsTo(Order, { foreignKey: "orderId", as: "order", onDelete: "CASCADE" });
ProductReview.belongsTo(User, { foreignKey: "repliedBy", as: "replier", onDelete: "SET NULL" });
ProductReview.belongsTo(User, { foreignKey: "hiddenBy", as: "moderator", onDelete: "SET NULL" });

export default ProductReview;
