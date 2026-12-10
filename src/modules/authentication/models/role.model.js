import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";

// Roles database mein hain, code mein nahi: naya role = nayi row.
// scope batata hai ki role kitna data dekh sakta hai:
//   platform -> saari shops (SUPER_ADMIN)
//   shop     -> sirf apni shop (SHOP_ADMIN, DELIVERY_PARTNER)
//   self     -> sirf apna data (CUSTOMER)
const Role = sequelize.define(
  "Role",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    key: { type: DataTypes.STRING(50), allowNull: false, unique: true },
    name: { type: DataTypes.STRING(100), allowNull: false },
    description: { type: DataTypes.STRING(255) },
    scope: {
      type: DataTypes.ENUM("platform", "shop", "self"),
      allowNull: false,
      defaultValue: "self",
    },
    // System roles delete nahi ho sakte
    isSystem: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  },
  { tableName: "roles", underscored: true }
);

export default Role;
