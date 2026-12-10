import { Router } from "express";
import validate, { validateId } from "../../../middlewares/validate.js";
import { imageUpload } from "../../../middlewares/upload.js";
import { authenticate, authorize, assertPlatform, canAccessShop } from "../../authentication/index.js";
import AppError from "../../../core/AppError.js";
import { platformThemeValidator, shopThemeValidator } from "../validations/theme.validation.js";
import * as theme from "../controllers/theme.controller.js";

// /api/theme
//   GET  /                       -> dikhne wali theme (sabke liye, login nahi)
//   /platform/...                -> global theme: theme.platform.manage + platform scope
//   /shops/:shopId/...           -> shop theme: theme.shop.manage + wo shop (shop admin sirf apni)
const router = Router();

router.get("/", theme.effective);

const platformTarget = (req, res, next) => {
  assertPlatform(req.user);
  req.themeTarget = { type: "platform" };
  next();
};

const shopTarget = (req, res, next) => {
  // Doosri shop: "nahi mili" (pata bhi na chale ki hai)
  if (!canAccessShop(req.user, req.params.shopId)) {
    throw new AppError("Shop not found", 404, { code: "SHOP_NOT_FOUND" });
  }
  req.themeTarget = { type: "shop", shopId: req.params.shopId };
  next();
};

/** Ek target (platform/shop) ke saare routes: dekhna, save, reset, uploads */
const settingsRouter = (validator) => {
  const r = Router({ mergeParams: true });
  r.get("/", theme.get);
  r.put("/", validate(validator), theme.update);
  r.delete("/", theme.reset);
  r.post("/assets/:kind", imageUpload("image"), theme.uploadAsset);
  r.delete("/assets/:kind", theme.removeAsset);
  return r;
};

router.use("/platform", authenticate, authorize("theme.platform.manage"), platformTarget, settingsRouter(platformThemeValidator));
router.use(
  "/shops/:shopId",
  authenticate,
  authorize("theme.shop.manage"),
  validateId("shopId"),
  shopTarget,
  settingsRouter(shopThemeValidator)
);

export default router;
