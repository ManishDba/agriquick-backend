import { DataTypes } from "sequelize";
import sequelize from "../../../config/db.js";

// Kis role ke paas kaunsi permission hai (many-to-many)
const RolePermission = sequelize.define(
  "RolePermission",
  {
    roleId: { type: DataTypes.INTEGER, primaryKey: true },
    permissionId: { type: DataTypes.INTEGER, primaryKey: true },
  },
  { tableName: "role_permissions", underscored: true }
);

export default RolePermission;
