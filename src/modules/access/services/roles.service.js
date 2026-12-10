import { Op } from "sequelize";
import sequelize from "../../../config/db.js";
import { Role, Permission, User, ROLE_KEYS } from "../../authentication/index.js";
import AppError from "../../../core/AppError.js";
import { assertPlatform } from "./policy.service.js";

// Roles: database mein rehte hain. Naya role = nayi row, code nahi badalta.

const withPermissions = { model: Permission, as: "permissions", through: { attributes: [] } };

const serializeRole = (role, userCount) => ({
  id: role.id,
  key: role.key,
  name: role.name,
  description: role.description,
  scope: role.scope,
  isSystem: role.isSystem,
  permissions: (role.permissions || []).map((p) => p.key).sort(),
  ...(userCount !== undefined ? { userCount } : {}),
});

const countUsersByRole = async () => {
  const rows = await User.findAll({
    attributes: ["roleId", [sequelize.fn("COUNT", sequelize.col("id")), "count"]],
    group: ["roleId"],
    raw: true,
  });
  return Object.fromEntries(rows.map((r) => [r.roleId, Number(r.count)]));
};

const findRole = async (id, transaction) => {
  const role = await Role.findByPk(id, { include: [withPermissions], transaction });
  if (!role) throw new AppError("Role not found", 404, { code: "ROLE_NOT_FOUND" });
  return role;
};

const findPermissionsByKeys = async (keys, transaction) => {
  const unique = [...new Set(keys)];
  const found = await Permission.findAll({ where: { key: { [Op.in]: unique } }, transaction });
  if (found.length !== unique.length) {
    const known = found.map((p) => p.key);
    const unknown = unique.filter((k) => !known.includes(k)).join(", ");
    throw new AppError(`Unknown permissions: ${unknown}`, 400, { code: "PERMISSION_UNKNOWN", params: { keys: unknown } });
  }
  return found;
};

/** Saare roles (permissions + kitne users) */
export const listRoles = async () => {
  const [roles, counts] = await Promise.all([
    Role.findAll({ include: [withPermissions], order: [["id", "ASC"]] }),
    countUsersByRole(),
  ]);
  return roles.map((r) => serializeRole(r, counts[r.id] || 0));
};

/** Permissions ke saath saare roles: doosre services (users) ke liye */
export const listRolesWithPermissions = async () =>
  (await Role.findAll({ include: [withPermissions], order: [["id", "ASC"]] })).map((r) => serializeRole(r));

export const getRole = async (id) => {
  const role = await findRole(id);
  return serializeRole(role, await User.count({ where: { roleId: role.id } }));
};

export const createRole = async (actor, { key, name, description, scope, permissions = [] }) => {
  assertPlatform(actor);
  return sequelize.transaction(async (transaction) => {
    if (await Role.findOne({ where: { key }, transaction })) {
      throw new AppError("Role already exists", 409, { code: "ROLE_EXISTS" });
    }
    const role = await Role.create({ key, name, description, scope, isSystem: false }, { transaction });
    await role.setPermissions(await findPermissionsByKeys(permissions, transaction), { transaction });
    return serializeRole(await findRole(role.id, transaction), 0);
  });
};

/** Naam/description; scope sirf custom role ka, aur tab jab koi user us role mein na ho */
export const updateRole = async (actor, id, changes) => {
  assertPlatform(actor);
  const role = await findRole(id);
  const userCount = await User.count({ where: { roleId: role.id } });

  if (changes.scope !== undefined && changes.scope !== role.scope) {
    if (role.isSystem) throw new AppError("System role scope cannot be changed", 400, { code: "ROLE_SYSTEM_LOCKED" });
    if (userCount) {
      throw new AppError("Role has users; scope cannot be changed", 409, { code: "ROLE_IN_USE", params: { count: userCount } });
    }
  }

  await role.update(changes);
  return serializeRole(role, userCount);
};

/** Role ki permissions poori tarah badlo (di gayi list hi rahegi) */
export const setRolePermissions = async (actor, id, permissionKeys) => {
  assertPlatform(actor);
  return sequelize.transaction(async (transaction) => {
    const role = await findRole(id, transaction);
    if (role.key === ROLE_KEYS.SUPER_ADMIN) {
      throw new AppError("Super Admin always has all permissions", 400, { code: "SUPER_ADMIN_LOCKED" });
    }
    await role.setPermissions(await findPermissionsByKeys(permissionKeys, transaction), { transaction });
    const updated = await findRole(id, transaction);
    return serializeRole(updated, await User.count({ where: { roleId: role.id }, transaction }));
  });
};

/** Sirf custom role, aur tab jab koi user us role mein na ho */
export const deleteRole = async (actor, id) => {
  assertPlatform(actor);
  const role = await findRole(id);
  if (role.isSystem) throw new AppError("System roles cannot be deleted", 400, { code: "ROLE_SYSTEM_LOCKED" });

  const userCount = await User.count({ where: { roleId: role.id } });
  if (userCount) {
    throw new AppError("Role has users; move them to another role first", 409, {
      code: "ROLE_IN_USE",
      params: { count: userCount },
    });
  }

  await sequelize.transaction(async (transaction) => {
    await role.setPermissions([], { transaction });
    await role.destroy({ transaction });
  });
};
