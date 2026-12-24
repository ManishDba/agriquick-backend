import { Router } from "express";
import validate, { validateId } from "../../../middlewares/validate.js";
import { requireSuperAdmin } from "../middlewares/requireSuperAdmin.js";
import * as v from "../validations/platform.validation.js";
import * as c from "../controllers/platform.controller.js";

// /api/platform - SIRF SUPER_ADMIN (role key). Baaki admin kaam maujooda APIs se (shops, access, categories,
// brands, theme, reports, audit, notifications, offers, complaints) - unki apni permission jaanch.
const router = Router();
router.use(...requireSuperAdmin);
router.get("/overview", c.overview);
router.get("/settings", c.general);
router.put("/settings", validate(v.generalValidator), c.saveGeneral);
router.get("/modules", c.modules);
router.put("/modules/:name", validate(v.moduleValidator), c.setModule);
router.get("/shops/:id/modules", validateId(), c.shopModules); // kis shop ko kaunsa module
router.put("/shops/:id/modules/:name", validateId(), validate(v.moduleValidator), c.setShopModule);
router.get("/plans", c.plans);
router.patch("/shops/:id/plan", validateId(), validate(v.planValidator), c.setPlan);
router.get("/announcements", validate(v.pageQuery, "query"), c.announcements);
router.post("/announcements", validate(v.announcementValidator), c.announce);

export default router;
