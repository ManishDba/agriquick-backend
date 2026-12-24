import { Router } from "express";
import validate, { validateId } from "../../../middlewares/validate.js";
import { imageUpload } from "../../../middlewares/upload.js";
import { authenticate, authorize } from "../../authentication/index.js";
import * as v from "../validations/shop.validation.js";
import * as shops from "../controllers/shop.controller.js";

// /api/shops/...  Sab par login zaroori.
// Permission = route khol sakta hai ya nahi. Scope (service) = kaunsi shop:
// platform sab, shop admin sirf apni. Banana aur chalu/band karna sirf platform.
const router = Router();
router.use(authenticate);

router.get("/", authorize("shop.view"), validate(v.listShopsQueryValidator, "query"), shops.list);
router.get("/:id", authorize("shop.view"), validateId(), shops.get);
router.post("/", authorize("shop.manage"), validate(v.createShopValidator), shops.create);
router.patch("/:id", authorize("shop.update"), validateId(), validate(v.updateShopValidator), shops.update);
router.patch("/:id/status", authorize("shop.manage"), validateId(), validate(v.shopStatusValidator), shops.updateStatus);
// Grahak ke app mein kya dikhe: shop admin apni, super admin koi bhi shop
router.get("/:id/customer-app", authorize("shop.update"), validateId(), shops.customerApp);
router.put("/:id/customer-app/:key", authorize("shop.update"), validateId(), validate(v.customerFeatureValidator), shops.setCustomerFeature);
router.post("/:id/logo", authorize("shop.update"), validateId(), imageUpload("logo"), shops.uploadLogo);
router.delete("/:id/logo", authorize("shop.update"), validateId(), shops.removeLogo);

export default router;
