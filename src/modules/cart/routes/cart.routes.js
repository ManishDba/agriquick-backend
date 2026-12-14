import { Router } from "express";
import validate, { validateId } from "../../../middlewares/validate.js";
import { authenticate, authorize } from "../../authentication/index.js";
import * as v from "../validations/cart.validation.js";
import * as cart from "../controllers/cart.controller.js";

// /api/cart  (sab par login + cart.manage; har user sirf apni cart/wishlist)
// Shop: ?shopId= / body.shopId (koi bhi chalu shop); na de to user ki apni shop.
const router = Router();
router.use(authenticate, authorize("cart.manage"));

// Khareedne ke liye shops + shop ka maal (daam, stock, cart/wishlist nishaan)
router.get("/shops", cart.shops);
router.get("/catalog", validate(v.catalogQueryValidator, "query"), cart.catalogList);
router.get("/catalog/:productId", validateId("productId"), validate(v.shopQueryValidator, "query"), cart.catalogProduct); // product page

// Wishlist (product)
router.get("/wishlist", validate(v.shopQueryValidator, "query"), cart.wishlistGet);
router.put("/wishlist/:productId", validateId("productId"), validate(v.shopQueryValidator), cart.wishlistAdd);
router.delete("/wishlist/:productId", validateId("productId"), validate(v.shopQueryValidator, "query"), cart.wishlistRemove);

// Cart
router.get("/", validate(v.shopQueryValidator, "query"), cart.get);
router.delete("/", validate(v.shopQueryValidator, "query"), cart.clear);
router.post("/validate", validate(v.shopQueryValidator), cart.validate); // checkout se pehle
router.post("/items", validate(v.addItemValidator), cart.addItem);
router.patch("/items/:itemId", validateId("itemId"), validate(v.updateItemValidator), cart.updateItem);
router.delete("/items/:itemId", validateId("itemId"), cart.removeItem);

export default router;
