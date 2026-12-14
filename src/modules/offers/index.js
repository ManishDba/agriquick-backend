import router from "./routes/offer.routes.js";
import Offer from "./models/offer.model.js";
import { offerCounts } from "./services/offer.service.js";

// Offers / promotions: /api/offers (platform-wide ya shop ke). Band: FEATURE_OFFERS=false
export { Offer, offerCounts };

export default { name: "offers", basePath: "offers", router, alwaysEnabled: false };
