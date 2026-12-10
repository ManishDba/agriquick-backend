import router from "./routes/brand.routes.js";
import Brand from "./models/brand.model.js";

// Brand Management: /api/brands (global + shop). Model products module bhi lega.
// Band: .env mein FEATURE_BRANDS=false
export { Brand };

export default {
  name: "brands",
  basePath: "brands",
  router,
  alwaysEnabled: false,
};
