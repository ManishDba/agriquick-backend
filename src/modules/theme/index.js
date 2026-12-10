import router from "./routes/theme.routes.js";
import AppSetting from "./models/appSetting.model.js";

// Theme & App Settings: /api/theme
// Platform theme (app_settings) + shop theme (shops.branding). Frontend CSS variables se lagata hai.
// Band karna ho: .env mein FEATURE_THEME=false (tab app default theme par chalti hai)
export { AppSetting };

export default {
  name: "theme",
  basePath: "theme",
  router,
  alwaysEnabled: false,
};
