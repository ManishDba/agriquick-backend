import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import { Shop } from "../../shops/index.js";
import { User } from "../../authentication/models/index.js";
import { DISCOUNT_TYPES } from "../config/offer.options.js";

// Offer / promotion: kis shop ka (khaali = sab shops), code (marzi se, unique), chhoot (% ya ₹), kab se kab tak.
// Customers ko chalu offers dikhte hain. (Checkout par code lagana: aage - abhi sirf dikhana / sambhalna.)
const Offer = sequelize.define(
  "Offer",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    shopId: { type: DataTypes.INTEGER },
    title: { type: DataTypes.STRING(120), allowNull: false },
    description: { type: DataTypes.STRING(500) },
    code: { type: DataTypes.STRING(20), unique: true },
    discountType: { type: DataTypes.ENUM(...DISCOUNT_TYPES), allowNull: false },
    discountValue: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
    minOrderAmount: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
    maxDiscount: { type: DataTypes.DECIMAL(12, 2) },
    startsAt: { type: DataTypes.DATEONLY, allowNull: false },
    endsAt: { type: DataTypes.DATEONLY, allowNull: false },
    active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    createdBy: { type: DataTypes.INTEGER },
    updatedBy: { type: DataTypes.INTEGER },
  },
  { tableName: "offers", underscored: true, indexes: [{ fields: ["shop_id", "active", "ends_at"] }] }
);

Offer.belongsTo(Shop, { foreignKey: "shopId", as: "shop", onDelete: "CASCADE" });
Offer.belongsTo(User, { foreignKey: "createdBy", as: "creator", onDelete: "SET NULL" });

export default Offer;
