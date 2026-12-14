import router from "./routes/review.routes.js";
import { ProductReview, ReviewImage } from "./models/index.js";
import { productSummary, summaries } from "./services/review.service.js";

// Customer Reviews & Ratings: /api/reviews
// Sirf poore hue (DELIVERED) order ke product par, ek order + product = ek review (1-5 star, likha, 3 tak tasveer).
// Customer apna badle / mitaye; shop admin jawab de; super admin chhupaye (wajah ke saath).
// Average / ginti sirf PUBLISHED se (product page, catalog cards). Band: FEATURE_REVIEWS=false
export { ProductReview, ReviewImage, productSummary, summaries };

export default {
  name: "reviews",
  basePath: "reviews",
  router,
  alwaysEnabled: false,
};
