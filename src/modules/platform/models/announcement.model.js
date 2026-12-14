import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import { User } from "../../authentication/models/index.js";

// Super admin ki ghoshna (announcement): kin roles / kis shop ko, kin raaston se, kitno ko gayi. Bhejna notifications se.
const Announcement = sequelize.define(
  "Announcement",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    title: { type: DataTypes.STRING(120), allowNull: false },
    message: { type: DataTypes.TEXT, allowNull: false },
    roles: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
    shopId: { type: DataTypes.INTEGER },
    channels: { type: DataTypes.JSONB, allowNull: false, defaultValue: ["IN_APP"] },
    recipients: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    createdBy: { type: DataTypes.INTEGER },
  },
  { tableName: "announcements", underscored: true, updatedAt: false }
);

Announcement.belongsTo(User, { foreignKey: "createdBy", as: "creator", onDelete: "SET NULL" });

export default Announcement;
