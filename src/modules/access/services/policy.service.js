import AppError from "../../../core/AppError.js";
import { isPlatform, assertPlatform } from "../../authentication/index.js";

// Access management ke niyam ek jagah. Role keys hardcode nahi: sirf scope aur
// permissions dekhe jaate hain, isliye naye roles bina code badle kaam karte hain.
// Roles aur permissions saari shops ke liye common hain (global), isliye inhe
// sirf platform scope wala (assertPlatform) badal sakta hai.
export { isPlatform, assertPlatform };

const SCOPE_RANK = { self: 0, shop: 1, platform: 2 };

/**
 * Actor ye role kisi user ko de/sambhal sakta hai?
 *   platform -> haan
 *   baaki    -> role ka scope actor se bada na ho, aur role ki saari permissions
 *               actor ke paas hon (koi apne se zyada taakat kisi ko nahi de sakta)
 * role = { scope, permissions: ["key", ...] }
 */
export const canManageRole = (actor, role) => {
  if (isPlatform(actor)) return true;
  if (SCOPE_RANK[role.scope] > SCOPE_RANK[actor.role.scope]) return false;
  return role.permissions.every((key) => actor.permissions.includes(key));
};

export const assertCanManageRole = (actor, role) => {
  if (!canManageRole(actor, role)) {
    throw new AppError("You cannot manage users with this role", 403, { code: "ROLE_NOT_ALLOWED" });
  }
};
