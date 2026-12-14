import router from "./routes/platform.routes.js";
import Announcement from "./models/announcement.model.js";
import { loadModuleOverrides } from "./services/platform.service.js";
import { requireSuperAdmin } from "./middlewares/requireSuperAdmin.js";

// Super Admin panel ka backend: /api/platform (sirf SUPER_ADMIN): platform settings, modules ka runtime switch,
// shop plans (subscription, future-ready), ghoshna (announcement), panel overview. Baaki admin kaam maujooda modules ke APIs se.
export { Announcement, requireSuperAdmin };

let timer = null;

export default {
  name: "platform",
  basePath: "platform",
  router,
  alwaysEnabled: true,
  /** Server start: modules ka switch DB se; phir har minute (kai servers ek jaise rahein) */
  start: () => {
    const load = () => loadModuleOverrides().catch((err) => console.error("[platform] module switches load failed:", err.message));
    load();
    if (!timer) {
      timer = setInterval(load, 60_000);
      timer.unref();
    }
  },
};
