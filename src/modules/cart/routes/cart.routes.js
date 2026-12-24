import { Router } from "express";
import validate, { validateId } from "../../../middlewares/validate.js";
import { authenticate, authorize } from "../../authentication/index.js";
import { optionalAuthenticate, customerFeature } from "../../authentication/middlewares/authenticate.js";
import * as v from "../validations/cart.validation.js";
import * as cart from "../controllers/cart.controller.js";

// /api/cart. Shop: ?shopId= / body.shopId (koi bhi chalu shop); na de to user ki apni shop (guest: site ki shop).
const router = Router();

// ---- Bina login bhi (guest dekh sake, cart browser mein): shops, catalog, product page, guest cart ka hisaab ----
router.get("/shops", cart.shops);
router.get("/storefront", optionalAuthenticate, validate(v.shopQueryValidator, "query"), cart.storefront); // home page
router.get("/catalog", optionalAuthenticate, validate(v.catalogQueryValidator, "query"), cart.catalogList);
router.get("/catalog/:productId", optionalAuthenticate, validateId("productId"), validate(v.shopQueryValidator, "query"), cart.catalogProduct); // product page
router.post("/guest/preview", validate(v.guestCartValidator), cart.guestPreview);

// ---- Baaki: login + cart.manage (har user sirf apni cart / wishlist) ----
router.use(authenticate, authorize("cart.manage"));
router.post("/merge", validate(v.guestCartValidator), cart.merge); // login ke baad guest cart account mein

// Wishlist (product)
router.use("/wishlist", customerFeature("wishlist"));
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
