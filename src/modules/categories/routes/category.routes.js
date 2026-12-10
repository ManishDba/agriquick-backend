import { Router } from "express";
import validate, { validateId } from "../../../middlewares/validate.js";
import { imageUpload } from "../../../middlewares/upload.js";
import { authenticate, authorize } from "../../authentication/index.js";
import * as v from "../validations/category.validation.js";
import * as categories from "../controllers/category.controller.js";

// /api/categories
//   GET /public        -> customers ke liye chalu categories ka ped (login nahi)
//   baaki              -> category.manage. Kaunsi category: service (platform sab, shop admin global padhe + apni badle)
const router = Router();

router.get("/public", categories.publicTree);

router.use(authenticate, authorize("category.manage"));
router.get("/", validate(v.listCategoriesQueryValidator, "query"), categories.list);
router.get("/tree", categories.tree);
router.get("/:id", validateId(), categories.get);
router.post("/", validate(v.createCategoryValidator), categories.create);
router.patch("/:id", validateId(), validate(v.updateCategoryValidator), categories.update);
router.patch("/:id/status", validateId(), validate(v.categoryStatusValidator), categories.updateStatus);
router.delete("/:id", validateId(), categories.remove);
router.post("/:id/image", validateId(), imageUpload("image"), categories.uploadImage);
router.delete("/:id/image", validateId(), categories.removeImage);

export default router;
