import router from "./routes/auth.routes.js";
import { authenticate } from "./middlewares/authenticate.js";
import { authorize, authorizeAny } from "./middlewares/authorize.js";
import { requireSuperAdmin } from "./middlewares/requireSuperAdmin.js";
import { getEffectiveOtpConfig } from "./services/otpConfig.service.js";
import { sendCodeToUser } from "./services/codeSender.service.js";
import {
  isPlatform,
  assertPlatform,
  canSeeShared,
  canEditShared,
  sharedVisibleWhere,
  canAccessShop,
  assertShopAccess,
  canAccessRecord,
  assertRecordAccess,
  scopeWhere,
} from "./services/access.service.js";
import { User, Role, Permission } from "./models/index.js";
import { ROLE_KEYS } from "./config/rbac.defaults.js";

// Public API: doosre modules sirf yahan se import karein
//   import { authenticate, authorize, scopeWhere } from "../authentication/index.js";
export {
  authenticate,
  authorize,
  authorizeAny,
  requireSuperAdmin,
  getEffectiveOtpConfig,
  sendCodeToUser,
  isPlatform,
  assertPlatform,
  canSeeShared,
  canEditShared,
  sharedVisibleWhere,
  canAccessShop,
  assertShopAccess,
  canAccessRecord,
  assertRecordAccess,
  scopeWhere,
  User,
  Role,
  Permission,
  ROLE_KEYS,
};

export default {
  name: "authentication",
  basePath: "auth",
  router,
  alwaysEnabled: true, // login kabhi band nahi
};
