import Role from "./role.model.js";
import Permission from "./permission.model.js";
import RolePermission from "./rolePermission.model.js";
import User from "./user.model.js";
import OtpCode from "./otpCode.model.js";
import OtpSetting from "./otpSetting.model.js";
import Shop from "../../shops/models/shop.model.js"; // seedha model (shops/index.js se import cycle na bane)

// Relationships
Role.belongsToMany(Permission, {
  through: RolePermission,
  foreignKey: "roleId",
  otherKey: "permissionId",
  as: "permissions",
});
Permission.belongsToMany(Role, {
  through: RolePermission,
  foreignKey: "permissionId",
  otherKey: "roleId",
  as: "roles",
});

User.belongsTo(Role, { foreignKey: "roleId", as: "role" });
Role.hasMany(User, { foreignKey: "roleId", as: "users" });

User.belongsTo(Shop, { foreignKey: "shopId", as: "shop" });
Shop.hasMany(User, { foreignKey: "shopId", as: "users" });

OtpSetting.belongsTo(Shop, { foreignKey: "shopId", as: "shop" });

export { Role, Permission, RolePermission, User, OtpCode, OtpSetting };
