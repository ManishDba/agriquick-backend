import AppError from "../../../core/AppError.js";

// authenticate ke BAAD lagao.
//   router.post("/", authenticate, authorize("product.create"), createProduct)

/** Saari di gayi permissions honi chahiye */
export const authorize =
  (...permissions) =>
  (req, res, next) => {
    if (!req.user) throw new AppError("Login required", 401, { code: "AUTH_REQUIRED" });
    const missing = permissions.filter((p) => !req.user.permissions.includes(p));
    if (missing.length) throw new AppError("You do not have permission to do this", 403, { code: "PERMISSION_DENIED" });
    next();
  };

/** Inme se koi ek permission kaafi hai */
export const authorizeAny =
  (...permissions) =>
  (req, res, next) => {
    if (!req.user) throw new AppError("Login required", 401, { code: "AUTH_REQUIRED" });
    if (!permissions.some((p) => req.user.permissions.includes(p))) {
      throw new AppError("You do not have permission to do this", 403, { code: "PERMISSION_DENIED" });
    }
    next();
  };
