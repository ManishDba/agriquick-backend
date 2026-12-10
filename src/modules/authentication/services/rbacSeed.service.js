import { Role, Permission, User } from "../models/index.js";
import { DEFAULT_PERMISSIONS, DEFAULT_ROLES, ROLE_KEYS } from "../config/rbac.defaults.js";

// Idempotent: baar-baar chalana safe hai. Jo nahi hai wahi banata hai,
// database mein jodi gayi extra permissions ko hataata nahi.
export const seedRolesAndPermissions = async () => {
  for (const p of DEFAULT_PERMISSIONS) {
    const [permission] = await Permission.findOrCreate({
      where: { key: p.key },
      defaults: { description: p.description, group: p.group, isSystem: true },
    });
    if (!permission.isSystem) await permission.update({ isSystem: true });
  }
  const allPermissions = await Permission.findAll();

  for (const r of DEFAULT_ROLES) {
    const [role] = await Role.findOrCreate({
      where: { key: r.key },
      defaults: { name: r.name, scope: r.scope, isSystem: true },
    });

    const wanted =
      r.permissions === "*"
        ? allPermissions
        : allPermissions.filter((p) => r.permissions.includes(p.key));

    await role.addPermissions(wanted); // sirf missing jodta hai
  }
};

export const seedSuperAdmin = async (email, shopId = null) => {
  if (!email) return null;
  const role = await Role.findOne({ where: { key: ROLE_KEYS.SUPER_ADMIN } });

  const [user, created] = await User.findOrCreate({
    where: { email: email.trim().toLowerCase() },
    defaults: { name: "Super Admin", roleId: role.id, shopId, status: "active" },
  });

  if (!created && user.roleId !== role.id) {
    user.roleId = role.id;
    await user.save();
  }
  return { user, created };
};
