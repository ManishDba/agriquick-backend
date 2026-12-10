import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import Shop from "../../shops/models/shop.model.js";

// Supplier (jis se shop maal kharidti hai). Hamesha kisi ek shop ka (shopId zaroori).
// Delete nahi hota, sirf band (inactive) - taaki purani kharid/payment ka hisaab bacha rahe.
const Supplier = sequelize.define(
  "Supplier",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    shopId: { type: DataTypes.INTEGER, allowNull: false },
    name: { type: DataTypes.STRING(150), allowNull: false },
    contactPerson: { type: DataTypes.STRING(150) },
    phone: { type: DataTypes.STRING(20), allowNull: false }, // +91XXXXXXXXXX
    email: { type: DataTypes.STRING(255) },
    address: { type: DataTypes.STRING(255) },
    city: { type: DataTypes.STRING(100) },
    state: { type: DataTypes.STRING(100) },
    pincode: { type: DataTypes.STRING(6) },
    gstNumber: { type: DataTypes.STRING(15) }, // shop ke andar unique
    notes: { type: DataTypes.TEXT },
    // App shuru karne se pehle ka baaki (shop ko supplier ko dena hai)
    openingBalance: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
    status: { type: DataTypes.ENUM("active", "inactive"), allowNull: false, defaultValue: "active" },
  },
  {
    tableName: "suppliers",
    underscored: true,
    indexes: [{ fields: ["shop_id"] }, { fields: ["status"] }],
  }
);

Supplier.belongsTo(Shop, { foreignKey: "shopId", as: "shop", onDelete: "RESTRICT" });

export default Supplier;
