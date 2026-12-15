import AppError from "../../../core/AppError.js";
import { authenticate } from "./authenticate.js";
import { ROLE_KEYS } from "../config/rbac.defaults.js";

/** Login + sirf SUPER_ADMIN role (platform scope ka koi aur custom role bhi nahi). Platform panel + OTP settings. */
export const requireSuperAdmin = [
  authenticate,
  (req, res, next) => {
    if (req.user.role.key !== ROLE_KEYS.SUPER_ADMIN) throw new AppError("Only the super admin can do this", 403, { code: "SUPER_ADMIN_ONLY" });
    next();
  },
];
