import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import { User } from "../../authentication/models/index.js";

// Partner ki live GPS pings (sirf sahmati ke saath, delivery chal rahi ho tab).
// Thodi der ke liye: LOCATION_RETENTION_HOURS baad aur sharing band karte hi mita di jaati hain.
const DeliveryLocation = sequelize.define(
  "DeliveryLocation",
  {
    id: { type: DataTypes.BIGINT, autoIncrement: true, primaryKey: true },
    partnerId: { type: DataTypes.INTEGER, allowNull: false },
    lat: { type: DataTypes.DECIMAL(9, 6), allowNull: false },
    lng: { type: DataTypes.DECIMAL(9, 6), allowNull: false },
    accuracy: { type: DataTypes.FLOAT }, // metre
    heading: { type: DataTypes.FLOAT }, // degree
    speed: { type: DataTypes.FLOAT }, // m/s
    recordedAt: { type: DataTypes.DATE, allowNull: false },
  },
  { tableName: "delivery_locations", underscored: true, timestamps: false, indexes: [{ fields: ["partner_id", "recorded_at"] }, { fields: ["recorded_at"] }] }
);

DeliveryLocation.belongsTo(User, { foreignKey: "partnerId", as: "partner", onDelete: "CASCADE" });

export default DeliveryLocation;
