import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";

// Shop ke paisa lene ke khate: UPI (kai UPI ID), BANK (khata + IFSC), CASH (counter / galla).
// Har type ka ek default (bhugtan darj karte waqt account na chuna to wahi). Use ho chuka khata mitta nahi, band hota hai.
export const ACCOUNT_TYPES = ["UPI", "BANK", "CASH"];
// Bhugtan ka tareeka -> kis type ke khate mein
export const METHOD_ACCOUNT_TYPE = { UPI: "UPI", CARD: "BANK", BANK_TRANSFER: "BANK", CASH: "CASH" };

const PaymentAccount = sequelize.define(
  "PaymentAccount",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    shopId: { type: DataTypes.INTEGER, allowNull: false, references: { model: "shops", key: "id" }, onDelete: "CASCADE" },
    type: { type: DataTypes.ENUM(...ACCOUNT_TYPES), allowNull: false },
    label: { type: DataTypes.STRING(80), allowNull: false }, // "PhonePe Business", "SBI current", "Counter 1"
    upiId: { type: DataTypes.STRING(100) },
    holderName: { type: DataTypes.STRING(100) },
    bankName: { type: DataTypes.STRING(100) },
    accountNumber: { type: DataTypes.STRING(30) },
    ifsc: { type: DataTypes.STRING(11) },
    isDefault: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    status: { type: DataTypes.ENUM("active", "inactive"), allowNull: false, defaultValue: "active" },
    createdBy: { type: DataTypes.INTEGER },
  },
  { tableName: "payment_accounts", underscored: true, indexes: [{ fields: ["shop_id", "type"] }] }
);

export default PaymentAccount;
