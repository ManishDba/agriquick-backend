import AppError from "../../../core/AppError.js";
import { authenticate } from "../../authentication/index.js";
import { ROLE_KEYS } from "../../authentication/config/rbac.defaults.js";

/** Login + sirf SUPER_ADMIN role (platform scope ka koi aur custom role bhi nahi) */
export const requireSuperAdmin = [
  authenticate,
  (req, res, next) => {
    if (req.user.role.key !== ROLE_KEYS.SUPER_ADMIN) throw new AppError("Only the super admin can do this", 403, { code: "SUPER_ADMIN_ONLY" });
    next();
  },
];
