import router from "./routes/access.routes.js";
import { canManageRole, isPlatform } from "./services/policy.service.js";

// User & Role Management: users, roles, permissions  ->  /api/access/*
// Models authentication module ke hain (login unhi par chalta hai); ye module
// sirf unka admin kaam karta hai. Band karna ho: .env mein FEATURE_ACCESS=false
export { canManageRole, isPlatform };

export default {
  name: "access",
  basePath: "access",
  router,
  alwaysEnabled: false,
};
