import router from "./routes/product.routes.js";
import { Product, ProductVariant, VariantShopPrice, ProductImage } from "./models/index.js";

// Product Management: /api/products (global catalog + shop products, variants/pack size,
// shop ka apna daam, images). Inventory/orders aage ProductVariant se judenge.
// Band: .env mein FEATURE_PRODUCTS=false
export { Product, ProductVariant, VariantShopPrice, ProductImage };

export default {
  name: "products",
  basePath: "products",
  router,
  alwaysEnabled: false,
};
