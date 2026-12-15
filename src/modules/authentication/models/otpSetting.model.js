import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";

// Login OTP ki settings (sirf SUPER_ADMIN badalta hai).
//   scope "global"   -> sab shops ka default (na ho to .env: AUTH_OTP_CHANNELS + NOTIFY_OTP_*_PROVIDER)
//   scope "shop:<id>" -> us shop ka apna; inheritGlobal = true ho to global hi chalta hai
// providers = { email: { provider, config }, sms: ..., whatsapp: ... }  (config mein secret kabhi nahi)
//   provider "inherit" = shop -> global, global -> .env
// secretsCipher = { email: { provider, values: { password } }, ... } AES-256-GCM (core/secretBox, CONFIG_ENCRYPTION_KEY)
const OtpSetting = sequelize.define(
  "OtpSetting",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    scope: { type: DataTypes.STRING(30), allowNull: false, unique: true },
    shopId: { type: DataTypes.INTEGER, references: { model: "shops", key: "id" }, onDelete: "CASCADE" },
    inheritGlobal: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    enabledChannels: { type: DataTypes.JSONB, allowNull: false, defaultValue: ["email"] },
    preferredChannel: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "email" },
    fallbackChannel: { type: DataTypes.STRING(20) },
    providers: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} },
    secretsCipher: { type: DataTypes.TEXT },
    updatedBy: { type: DataTypes.INTEGER, references: { model: "users", key: "id" }, onDelete: "SET NULL" },
  },
  { tableName: "otp_settings", timestamps: true, indexes: [{ fields: ["shopId"] }] }
);

export default OtpSetting;
