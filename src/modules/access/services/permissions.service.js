import sequelize from "../../../config/db.js";
import { Role, Permission, ROLE_KEYS } from "../../authentication/index.js";
import AppError from "../../../core/AppError.js";
import { assertPlatform } from "./policy.service.js";

// Permissions: "<resource>.<action>" (jaise product.create).
// Key kabhi nahi badalti (code isi key se check karta hai); description/group badal sakte hain.

const serializePermission = (p, roleCount) => ({
  id: p.id,
  key: p.key,
  description: p.description,
  group: p.group,
  isSystem: p.isSystem,
  ...(roleCount !== undefined ? { roleCount } : {}),
});

const findPermission = async (id) => {
  const permission = await Permission.findByPk(id, { include: [{ model: Role, as: "roles", attributes: ["id"] }] });
  if (!permission) throw new AppError("Permission not found", 404, { code: "PERMISSION_NOT_FOUND" });
  return permission;
};

export const listPermissions = async () => {
  const permissions = await Permission.findAll({
    include: [{ model: Role, as: "roles", attributes: ["id"], through: { attributes: [] } }],
    order: [["group", "ASC"], ["key", "ASC"]],
  });
  return permissions.map((p) => serializePermission(p, p.roles.length));
};

/** Nayi permission. SUPER_ADMIN ke paas hamesha saari permissions -> use turant mil jaati hai. */
export const createPermission = async (actor, { key, description, group }) => {
  assertPlatform(actor);
  return sequelize.transaction(async (transaction) => {
    if (await Permission.findOne({ where: { key }, transaction })) {
      throw new AppError("Permission already exists", 409, { code: "PERMISSION_EXISTS" });
    }
    const permission = await Permission.create(
      { key, description, group: group || key.split(".")[0], isSystem: false },
      { transaction }
    );
    const superAdmin = await Role.findOne({ where: { key: ROLE_KEYS.SUPER_ADMIN }, transaction });
    if (superAdmin) await superAdmin.addPermission(permission, { transaction });
    return serializePermission(permission, superAdmin ? 1 : 0);
  });
};

export const updatePermission = async (actor, id, changes) => {
  assertPlatform(actor);
  const permission = await findPermission(id);
  await permission.update(changes);
  return serializePermission(permission, permission.roles.length);
};

/** Sirf custom permission. Jin roles mein thi, wahan se bhi hat jaati hai. */
export const deletePermission = async (actor, id) => {
  assertPlatform(actor);
  const permission = await findPermission(id);
  if (permission.isSystem) {
    throw new AppError("System permissions cannot be deleted", 400, { code: "PERMISSION_SYSTEM_LOCKED" });
  }
  await sequelize.transaction(async (transaction) => {
    await permission.setRoles([], { transaction });
    await permission.destroy({ transaction });
  });
};
