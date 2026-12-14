import { Router } from "express";
import validate, { validateId } from "../../../middlewares/validate.js";
import { authenticate, authorize } from "../../authentication/index.js";
import * as v from "../validations/audit.validation.js";
import * as c from "../controllers/audit.controller.js";

// /api/audit - SIRF PADHNA (audit.view: super admin sab, shop admin apni shop). Banane / badalne / mitane ka
// koi raasta nahi (logs sirf system likhta hai; DB trigger bhi badlaav rokta hai).
const router = Router();
router.use(authenticate, authorize("audit.view"));
router.get("/", validate(v.listQuery, "query"), c.list);
router.get("/export", validate(v.exportQuery, "query"), c.exportLogs);
router.get("/:id", validateId(), c.get);

export default router;
