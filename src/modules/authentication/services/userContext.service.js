import { User, Role, Permission } from "../models/index.js";
import Shop from "../../shops/models/shop.model.js";

// User + role + permissions ek saath load karta hai.
// Yahi object req.user banta hai aur frontend ko bhi yahi jata hai.
export const loadUserContext = async (userId) => {
  const user = await User.findByPk(userId, {
    include: [
      {
        model: Role,
        as: "role",
        include: [{ model: Permission, as: "permissions", through: { attributes: [] } }],
      },
      { model: Shop, as: "shop", attributes: ["id", "name", "status", "logoUrl"] },
    ],
  });
  if (!user) return null;

  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    status: user.status,
    shopId: user.shopId,
    shop: user.shop
      ? { id: user.shop.id, name: user.shop.name, status: user.shop.status, logoUrl: user.shop.logoUrl }
      : null,
    themePreference: user.themePreference,
    language: user.language,
    tokenVersion: user.tokenVersion,
    role: {
      key: user.role.key,
      name: user.role.name,
      scope: user.role.scope,
    },
    permissions: user.role.permissions.map((p) => p.key).sort(),
  };
};

// Frontend ko bhejne layak (andar ki cheezein jaise tokenVersion nahi)
export const toPublicUser = (ctx) => {
  const { tokenVersion, ...rest } = ctx; // eslint-disable-line no-unused-vars
  return rest;
};
