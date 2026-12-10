import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";

// OTP kabhi plain text mein store nahi hota, sirf uska HMAC hash.
// identifier = email (ya future mein phone number)
const OtpCode = sequelize.define(
  "OtpCode",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    identifier: { type: DataTypes.STRING(255), allowNull: false },
    channel: {
      type: DataTypes.ENUM("email", "sms", "whatsapp"),
      allowNull: false,
    },
    purpose: { type: DataTypes.STRING(30), allowNull: false, defaultValue: "login" },
    codeHash: { type: DataTypes.STRING(128), allowNull: false },
    expiresAt: { type: DataTypes.DATE, allowNull: false },
    attempts: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    // Use ho gaya, ya naya OTP bhejne par purana radd ho gaya
    consumedAt: { type: DataTypes.DATE },
    requestIp: { type: DataTypes.STRING(64) },
  },
  {
    tableName: "otp_codes",
    underscored: true,
    indexes: [{ fields: ["identifier", "channel", "purpose", "created_at"] }],
  }
);

export default OtpCode;
