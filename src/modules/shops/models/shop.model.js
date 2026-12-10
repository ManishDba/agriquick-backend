import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";

// Multi-shop ki neev. Har shop-specific data (users, products, orders...)
// shop_id se is table se judta hai.
const Shop = sequelize.define(
  "Shop",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    name: { type: DataTypes.STRING(150), allowNull: false },
    // URL/pehchaan ke liye (jaise kisan-kendra-pune). Sirf platform admin badal sakta hai.
    slug: { type: DataTypes.STRING(150), allowNull: false, unique: true },
    // inactive -> shop ke staff (shop scope) login/API nahi chala sakte
    status: {
      type: DataTypes.ENUM("active", "inactive"),
      allowNull: false,
      defaultValue: "active",
    },
    ownerName: { type: DataTypes.STRING(150) }, // dukaan ka malik (proprietor)
    email: { type: DataTypes.STRING(255) },
    phone: { type: DataTypes.STRING(20) }, // +91XXXXXXXXXX
    address: { type: DataTypes.STRING(255) },
    city: { type: DataTypes.STRING(100) },
    state: { type: DataTypes.STRING(100) },
    pincode: { type: DataTypes.STRING(6) },
    gstNumber: { type: DataTypes.STRING(15), unique: true }, // khaali ho sakta hai
    logoUrl: { type: DataTypes.STRING(500) },
    logoKey: { type: DataTypes.STRING(255) }, // storage mein file ki pehchaan (hatane ke liye)
    // Shop branding (rang...) - theme module baad mein isko use karega
    branding: { type: DataTypes.JSONB, allowNull: true },
  },
  { tableName: "shops", underscored: true }
);

export default Shop;
