import { Router } from "express";
import validate, { validateId } from "../../../middlewares/validate.js";
import { imageUpload } from "../../../middlewares/upload.js";
import { authenticate, authorize } from "../../authentication/index.js";
import * as v from "../validations/brand.validation.js";
import * as brands from "../controllers/brand.controller.js";

// /api/brands
//   GET /public  -> customers ke liye chalu brands (login nahi)
//   baaki        -> brand.manage. Kaunsa brand: service (platform sab, shop admin global padhe + apne badle)
const router = Router();

router.get("/public", brands.publicList);

router.use(authenticate, authorize("brand.manage"));
router.get("/", validate(v.listBrandsQueryValidator, "query"), brands.list);
router.get("/:id", validateId(), brands.get);
router.post("/", validate(v.createBrandValidator), brands.create);
router.patch("/:id", validateId(), validate(v.updateBrandValidator), brands.update);
router.patch("/:id/status", validateId(), validate(v.brandStatusValidator), brands.updateStatus);
router.delete("/:id", validateId(), brands.remove);
router.post("/:id/logo", validateId(), imageUpload("logo"), brands.uploadLogo);
router.delete("/:id/logo", validateId(), brands.removeLogo);

export default router;
