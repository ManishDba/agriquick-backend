import { verifyAccessToken } from "../services/token.service.js";
import { setActor } from "../../../core/requestContext.js";
import { loadUserContext } from "../services/userContext.service.js";
import { authConfig } from "../config/auth.config.js";
import AppError from "../../../core/AppError.js";
import { assertShopActive } from "../services/access.service.js";

const extractToken = (req) => {
  // 1. Browser: httpOnly cookie   2. Mobile app / API: Authorization: Bearer <token>
  const fromCookie = req.cookies?.[authConfig.cookie.name];
  if (fromCookie) return fromCookie;
  const header = req.get("authorization") || "";
  return header.startsWith("Bearer ") ? header.slice(7) : null;
};

/**
 * Login zaroori. req.user = { id, role, permissions, shopId, ... }
 * Shop scope bhi yahin pakka hota hai:
 *   scope "shop"     -> req.shopId = user ki apni shop (header ignore, doosri shop nahi khol sakta)
 *   scope "platform" -> header wali shop (SUPER_ADMIN koi bhi shop chun sakta hai)
 *   scope "self"     -> header wali shop (customer jis shop se khareed raha hai)
 */
export const authenticate = async (req, res, next) => {
  const token = extractToken(req);
  if (!token) throw new AppError("Login required", 401, { code: "AUTH_REQUIRED" });

  let payload;
  try {
    payload = verifyAccessToken(token);
  } catch {
    throw new AppError("Session expired. Please log in again.", 401, { code: "SESSION_EXPIRED" });
  }

  const user = await loadUserContext(Number(payload.sub));
  if (!user || user.tokenVersion !== payload.ver) {
    throw new AppError("Session expired. Please log in again.", 401, { code: "SESSION_EXPIRED" });
  }
  if (user.status !== "active") {
    throw new AppError("Your account is not active", 403, { code: "ACCOUNT_INACTIVE" });
  }

  req.user = user;
  setActor(user); // audit log: is request ka actor
  if (user.role.scope === "shop") {
    if (!user.shopId) throw new AppError("No shop is linked to your account", 403, { code: "NO_SHOP_LINKED" });
    assertShopActive(user); // shop band -> staff ka kaam turant ruke
    req.shopId = String(user.shopId);
  }

  next();
};

/** Login ho to req.user (warna bhi aage) - jaise logout (audit mein kaun) */
export const optionalAuthenticate = async (req, res, next) => {
  try {
    await authenticate(req, res, () => {});
  } catch {
    // login nahi / token purana: koi baat nahi
  }
  next();
};
