import router from "./routes/notification.routes.js";
import Notification from "./models/notification.model.js";
import { notify } from "./services/notification.service.js";

// App ke andar suchnayein (header ki bell): /api/notifications
// Doosre modules: notify(userId, { type, title, data, link, dedupeKey }, { transaction })
export { Notification, notify };

export default {
  name: "notifications",
  basePath: "notifications",
  router,
  alwaysEnabled: true, // suchna dena kabhi band nahi (dikhana frontend flag se)
};
