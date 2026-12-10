// Module registry: app ke saare modules ki list.
// Naya module banane ke baad bas yahan import karke list mein jodo.

import health from "./health/index.js";
import shops from "./shops/index.js";
import authentication from "./authentication/index.js";
import access from "./access/index.js";
import theme from "./theme/index.js";
import categories from "./categories/index.js";

const modules = [
  health,
  shops,
  authentication,
  access, // users, roles, permissions (FEATURE_ACCESS=false se band)
  theme, // platform + shop theme (FEATURE_THEME=false se band)
  categories, // nested categories, global + shop (FEATURE_CATEGORIES=false se band)
  // products,
  // orders,
  // payments,
];

export default modules;
