import router from "./routes/category.routes.js";
import Category from "./models/category.model.js";
import { descendantIds } from "./services/category.service.js";

// Category Management: /api/categories (nested, global + shop)
// Model products module bhi lega. Band: .env mein FEATURE_CATEGORIES=false
export { Category, descendantIds };

export default {
  name: "categories",
  basePath: "categories",
  router,
  alwaysEnabled: false,
};
