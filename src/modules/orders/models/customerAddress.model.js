import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import { User } from "../../authentication/models/index.js";

// Customer ke save kiye pate (address book): checkout par chunne ke liye. Ek "default".
const CustomerAddress = sequelize.define(
  "CustomerAddress",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    userId: { type: DataTypes.INTEGER, allowNull: false },
    label: { type: DataTypes.STRING(40) }, // Ghar / Khet / Dukaan
    name: { type: DataTypes.STRING(150), allowNull: false },
    phone: { type: DataTypes.STRING(20), allowNull: false },
    address: { type: DataTypes.STRING(255), allowNull: false },
    landmark: { type: DataTypes.STRING(150) },
    city: { type: DataTypes.STRING(100), allowNull: false },
    state: { type: DataTypes.STRING(100), allowNull: false },
    pincode: { type: DataTypes.STRING(6), allowNull: false },
    isDefault: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  },
  { tableName: "customer_addresses", underscored: true, indexes: [{ fields: ["user_id"] }] }
);

CustomerAddress.belongsTo(User, { foreignKey: "userId", as: "user", onDelete: "CASCADE" });

export default CustomerAddress;
