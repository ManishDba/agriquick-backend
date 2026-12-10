import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";

// Sabhi roles ke liye ek hi User model. Password nahi hai (OTP login).
const User = sequelize.define(
  "User",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    name: { type: DataTypes.STRING(150) },
    email: {
      type: DataTypes.STRING(255),
      unique: true,
      set(value) {
        this.setDataValue("email", value ? value.trim().toLowerCase() : value);
      },
    },
    // Future: mobile/WhatsApp OTP ke liye
    phone: { type: DataTypes.STRING(20), unique: true },
    roleId: { type: DataTypes.INTEGER, allowNull: false },
    // SHOP_ADMIN / DELIVERY_PARTNER ki shop. SUPER_ADMIN ke liye null.
    shopId: { type: DataTypes.INTEGER, allowNull: true },
    status: {
      type: DataTypes.ENUM("active", "inactive", "blocked"),
      allowNull: false,
      defaultValue: "active",
    },
    themePreference: {
      type: DataTypes.ENUM("light", "dark", "system"),
      allowNull: false,
      defaultValue: "system",
    },
    // App ki bhasha (Hindi / English)
    language: {
      type: DataTypes.ENUM("en", "hi"),
      allowNull: false,
      defaultValue: "en",
    },
    lastLoginAt: { type: DataTypes.DATE },
    // Badhane par is user ke saare purane tokens bekaar (logout everywhere)
    tokenVersion: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  },
  { tableName: "users", underscored: true }
);

export default User;
