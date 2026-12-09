import router from "./health.routes.js";

// Module ka public "darwaza". Doosre modules sirf yahan se import karein,
// andar ki files (service/controller) se seedha nahi.
export default {
  name: "health",
  basePath: "health",
  router,
  alwaysEnabled: true, // health check kabhi band nahi hoga
};
