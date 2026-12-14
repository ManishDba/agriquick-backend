import router from "./routes/access.routes.js";
import { canManageRole, isPlatform } from "./services/policy.service.js";
import { createUser, updateUser, updateUserStatus } from "./services/users.service.js";

// User & Role Management: users, roles, permissions  ->  /api/access/*
// Models authentication module ke hain (login unhi par chalta hai); ye module
// sirf unka admin kaam karta hai. Band karna ho: .env mein FEATURE_ACCESS=false
// Delivery jaise modules: user banana / badalna / band karna (wahi niyam: scope, role, unique email/mobile)
export { canManageRole, isPlatform, createUser, updateUser, updateUserStatus };

export default {
  name: "access",
  basePath: "access",
  router,
  alwaysEnabled: false,
};
