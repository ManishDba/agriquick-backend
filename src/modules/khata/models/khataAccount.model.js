import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import Shop from "../../shops/models/shop.model.js";
import { User } from "../../authentication/models/index.js";
import { ACCOUNT_STATUSES } from "../config/khata.options.js";

// Shop ka customer khata. Har shop + customer ka ek. App wala customer (customerId) ho ya
// bina app ka kisan (sirf naam/mobile) - mobile milte hi app wale customer se jud jata hai.
// Balance yahan SAVE NAHI: hamesha entries se (udhar - jama). Delete nahi: band (inactive).
const KhataAccount = sequelize.define(
  "KhataAccount",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    shopId: { type: DataTypes.INTEGER, allowNull: false },
    customerId: { type: DataTypes.INTEGER },
    name: { type: DataTypes.STRING(150), allowNull: false },
    phone: { type: DataTypes.STRING(20) }, // +91XXXXXXXXXX
    village: { type: DataTypes.STRING(100) },
    address: { type: DataTypes.STRING(255) },
    creditDays: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 30 }, // udhar kitne din mein
    status: { type: DataTypes.ENUM(...ACCOUNT_STATUSES), allowNull: false, defaultValue: "active" },
    note: { type: DataTypes.STRING(500) },
    createdBy: { type: DataTypes.INTEGER },
  },
  {
    tableName: "khata_accounts",
    underscored: true,
    indexes: [
      { unique: true, fields: ["shop_id", "customer_id"] },
      { unique: true, fields: ["shop_id", "phone"] },
      { fields: ["shop_id", "name"] },
    ],
  }
);

KhataAccount.belongsTo(Shop, { foreignKey: "shopId", as: "shop", onDelete: "RESTRICT" });
KhataAccount.belongsTo(User, { foreignKey: "customerId", as: "customer", onDelete: "RESTRICT" });

export default KhataAccount;
