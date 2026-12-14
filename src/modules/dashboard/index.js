import router from "./routes/dashboard.routes.js";
import { DashboardLayout } from "./models/index.js";

// Dashboard Management: /api/dashboard
// Role-wise dashboard (super admin / shop admin / customer / delivery partner), configurable widgets
// (config/widgets.js), user ki banawat (dikhe / chhupe, kram, size). Data maujooda modules se (reports, orders,
// collections, cart, delivery) - koi naya business hisaab nahi. Band: FEATURE_DASHBOARD=false
export { DashboardLayout };

export default {
  name: "dashboard",
  basePath: "dashboard",
  router,
  alwaysEnabled: false,
};
