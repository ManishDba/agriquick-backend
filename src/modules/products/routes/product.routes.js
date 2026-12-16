import { Router } from "express";
import validate, { validateId } from "../../../middlewares/validate.js";
import { imageUpload } from "../../../middlewares/upload.js";
import { authenticate, authorize, authorizeAny } from "../../authentication/index.js";
import * as v from "../validations/product.validation.js";
import * as products from "../controllers/product.controller.js";

// /api/products
//   dekhna: product.create ya product.update; banana: product.create; badalna/daam/images: product.update
//   Kaunsa product: service (platform sab, shop admin global padhe + apne badle + global ka apna daam)
// Delete nahi: PATCH /:id/status se band.
const router = Router();
router.use(authenticate);

const canView = authorizeAny("product.create", "product.update");
const canEdit = authorize("product.update");

router.get("/", canView, validate(v.listProductsQueryValidator, "query"), products.list);
router.get("/:id", canView, validateId(), products.get);
router.post("/", authorize("product.create"), validate(v.createProductValidator), products.create);
router.patch("/:id", canEdit, validateId(), validate(v.updateProductValidator), products.update);
router.patch("/:id/status", canEdit, validateId(), validate(v.productStatusValidator), products.updateStatus);

// Shop admin: global product ke variant ka apni shop ka daam
router.put(
  "/:id/variants/:variantId/shop-price",
  canEdit,
  validateId(),
  validateId("variantId"),
  validate(v.shopPriceValidator),
  products.setShopPrice
);
router.delete("/:id/variants/:variantId/shop-price", canEdit, validateId(), validateId("variantId"), products.clearShopPrice);

// Images
router.post("/:id/images", canEdit, validateId(), imageUpload("image"), validate(v.imageMetaValidator), products.addImage);
router.patch("/:id/images/:imageId", canEdit, validateId(), validateId("imageId"), validate(v.imageMetaUpdateValidator), products.updateImageMeta);
router.delete("/:id/images/:imageId", canEdit, validateId(), validateId("imageId"), products.removeImage);
router.patch("/:id/images/:imageId/primary", canEdit, validateId(), validateId("imageId"), products.makePrimaryImage);

export default router;
