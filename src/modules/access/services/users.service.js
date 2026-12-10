import { Op } from "sequelize";
import { User, Role, Permission } from "../../authentication/index.js";
import { Shop } from "../../shops/index.js";
import AppError from "../../../core/AppError.js";
import { isPlatform, canManageRole, assertCanManageRole } from "./policy.service.js";
import { listRolesWithPermissions } from "./roles.service.js";

// Admin dwara users sambhalna. Har kaam actor (login user) ke scope tak seemit:
//   platform -> saari shops ke users
//   shop     -> sirf apni shop ke users (doosri shop ka user "nahi mila" dikhta hai)

const roleInclude = {
  model: Role,
  as: "role",
  include: [{ model: Permission, as: "permissions", attributes: ["key"], through: { attributes: [] } }],
};
const shopInclude = { model: Shop, as: "shop", attributes: ["id", "name"] };

const roleShape = (role) => ({
  id: role.id,
  key: role.key,
  name: role.name,
  scope: role.scope,
  permissions: (role.permissions || []).map((p) => p.key).sort(),
});

const serializeUser = (u, { withPermissions = false } = {}) => {
  const role = u.role ? roleShape(u.role) : null;
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    phone: u.phone,
    status: u.status,
    language: u.language,
    shopId: u.shopId,
    shop: u.shop ? { id: u.shop.id, name: u.shop.name } : null,
    role: role && { id: role.id, key: role.key, name: role.name, scope: role.scope },
    ...(withPermissions ? { permissions: role?.permissions || [] } : {}),
    lastLoginAt: u.lastLoginAt,
    createdAt: u.createdAt,
    updatedAt: u.updatedAt,
  };
};

const notFound = () => new AppError("User not found", 404, { code: "USER_NOT_FOUND" });

/** Users dekhne ka haq: platform ya shop scope. Self scope (customer) nahi. */
const assertCanViewUsers = (actor) => {
  if (!["platform", "shop"].includes(actor.role.scope)) {
    throw new AppError("You do not have permission to view users", 403, { code: "PERMISSION_DENIED" });
  }
};

/** Actor ke scope mein ho to user, warna 404 (doosri shop ka user hai ya nahi, ye bhi pata na chale) */
const findVisibleUser = async (actor, id) => {
  assertCanViewUsers(actor);
  const user = await User.findByPk(id, { include: [roleInclude, shopInclude] });
  if (!user) throw notFound();
  if (!isPlatform(actor) && Number(user.shopId) !== Number(actor.shopId)) throw notFound();
  return user;
};

const findRoleByKey = async (key) => {
  const role = await Role.findOne({ where: { key }, include: roleInclude.include });
  if (!role) throw new AppError("Role not found", 400, { code: "ROLE_NOT_FOUND" });
  return roleShape(role);
};

const assertShopExists = async (shopId) => {
  if (!(await Shop.findByPk(shopId))) throw new AppError("Shop not found", 400, { code: "SHOP_NOT_FOUND" });
};

/**
 * User ki shop tay karo:
 *   shop wala actor  -> hamesha apni shop (request mein kuch bhi bheje)
 *   platform role    -> koi shop nahi
 *   shop role        -> shop zaroori
 *   self role        -> shop optional (customer ki "home" shop)
 */
const resolveShop = async (actor, role, requestedShopId) => {
  let shopId = requestedShopId ?? null;
  if (!isPlatform(actor)) shopId = actor.shopId;
  if (role.scope === "platform") return null;
  if (role.scope === "shop" && !shopId) {
    throw new AppError("A shop is required for this role", 400, { code: "SHOP_REQUIRED" });
  }
  if (shopId) await assertShopExists(shopId);
  return shopId;
};

const assertUnique = async ({ email, phone }, exceptId) => {
  const notSelf = exceptId ? { id: { [Op.ne]: exceptId } } : {};
  if (email && (await User.findOne({ where: { email, ...notSelf } }))) {
    throw new AppError("An account with this email already exists", 409, { code: "EMAIL_TAKEN" });
  }
  if (phone && (await User.findOne({ where: { phone, ...notSelf } }))) {
    throw new AppError("An account with this mobile number already exists", 409, { code: "PHONE_TAKEN" });
  }
};

/** Search + filters + pagination */
export const listUsers = async (actor, { search, roleKey, status, shopId, page = 1, limit = 20 } = {}) => {
  assertCanViewUsers(actor);

  const where = {};
  if (isPlatform(actor)) {
    if (shopId) where.shopId = shopId;
  } else {
    where.shopId = actor.shopId; // apni shop ke hi users
  }
  if (status) where.status = status;
  if (search) {
    const like = { [Op.iLike]: `%${search.replace(/[%_\\]/g, "\\$&")}%` };
    where[Op.or] = [{ name: like }, { email: like }, { phone: like }];
  }

  const { rows, count } = await User.findAndCountAll({
    where,
    include: [{ ...roleInclude, ...(roleKey ? { where: { key: roleKey } } : {}) }, shopInclude],
    order: [["createdAt", "DESC"], ["id", "DESC"]],
    limit,
    offset: (page - 1) * limit,
    distinct: true,
  });

  return {
    users: rows.map((u) => serializeUser(u)),
    pagination: { page, limit, total: count, pages: Math.max(1, Math.ceil(count / limit)) },
  };
};

export const getUser = async (actor, id) => serializeUser(await findVisibleUser(actor, id), { withPermissions: true });

export const createUser = async (actor, { name, email, phone, roleKey, shopId }) => {
  const role = await findRoleByKey(roleKey);
  assertCanManageRole(actor, role);
  const targetShopId = await resolveShop(actor, role, shopId);
  await assertUnique({ email, phone });

  const user = await User.create({ name, email, phone, roleId: role.id, shopId: targetShopId, status: "active" });
  return getUser(actor, user.id);
};

/** Naam, mobile, role, shop. Apna role/shop khud nahi badal sakte. */
export const updateUser = async (actor, id, changes) => {
  const user = await findVisibleUser(actor, id);
  const isSelf = Number(user.id) === Number(actor.id);
  const currentRole = roleShape(user.role);
  if (!isSelf) assertCanManageRole(actor, currentRole);

  const roleChanging = changes.roleKey !== undefined && changes.roleKey !== currentRole.key;
  const shopChanging = changes.shopId !== undefined && Number(changes.shopId) !== Number(user.shopId);
  if (isSelf && (roleChanging || shopChanging)) {
    throw new AppError("You cannot change your own role or shop", 400, { code: "SELF_ROLE_CHANGE" });
  }

  const update = {};
  if (changes.name !== undefined) update.name = changes.name;
  if (changes.phone !== undefined) {
    await assertUnique({ phone: changes.phone }, user.id);
    update.phone = changes.phone;
  }

  if (roleChanging || shopChanging) {
    const role = roleChanging ? await findRoleByKey(changes.roleKey) : currentRole;
    assertCanManageRole(actor, role);
    update.roleId = role.id;
    update.shopId = await resolveShop(actor, role, changes.shopId !== undefined ? changes.shopId : user.shopId);
  }

  await user.update(update);
  return getUser(actor, user.id);
};

export const updateUserStatus = async (actor, id, status) => {
  if (Number(id) === Number(actor.id)) {
    throw new AppError("You cannot change your own status", 400, { code: "SELF_STATUS_CHANGE" });
  }
  const user = await findVisibleUser(actor, id);
  assertCanManageRole(actor, roleShape(user.role));

  const update = { status };
  // Block/inactive karte hi us user ke saare sessions khatam
  if (status !== "active" && user.status === "active") update.tokenVersion = user.tokenVersion + 1;
  await user.update(update);
  return getUser(actor, user.id);
};

/** User form ke liye: actor kaunse roles de sakta hai, kaunsi shops chun sakta hai */
export const getFormOptions = async (actor) => {
  assertCanViewUsers(actor);
  const roles = (await listRolesWithPermissions()).filter((role) => canManageRole(actor, role));
  const shops = await Shop.findAll({
    attributes: ["id", "name", "status"],
    where: isPlatform(actor) ? {} : { id: actor.shopId },
    order: [["name", "ASC"]],
  });
  return {
    roles: roles.map(({ id, key, name, scope }) => ({ id, key, name, scope })),
    shops: shops.map((s) => ({ id: s.id, name: s.name, status: s.status })),
    statuses: ["active", "inactive", "blocked"],
  };
};
