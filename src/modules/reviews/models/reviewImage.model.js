import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import ProductReview from "./review.model.js";

// Review ki tasveerein (public, product images jaisi storage). Max LIMITS.images.
const ReviewImage = sequelize.define(
  "ReviewImage",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    reviewId: { type: DataTypes.INTEGER, allowNull: false },
    url: { type: DataTypes.STRING(500), allowNull: false },
    imageKey: { type: DataTypes.STRING(300), allowNull: false },
    sortOrder: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  },
  { tableName: "review_images", underscored: true, updatedAt: false, indexes: [{ fields: ["review_id"] }] }
);

ReviewImage.belongsTo(ProductReview, { foreignKey: "reviewId", as: "review", onDelete: "CASCADE" });
ProductReview.hasMany(ReviewImage, { foreignKey: "reviewId", as: "images" });

export default ReviewImage;
