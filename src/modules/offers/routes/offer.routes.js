import { Router } from "express";
import validate, { validateId } from "../../../middlewares/validate.js";
import { authenticate, authorize } from "../../authentication/index.js";
import { optionalAuthenticate } from "../../authentication/middlewares/authenticate.js";
import * as v from "../validations/offer.validation.js";
import * as c from "../controllers/offer.controller.js";

// /api/offers - chalu offers: sab (guest bhi, dukan dekhte waqt); sambhalna: offer.manage (super admin sab, shop admin apni shop)
const router = Router();
router.get("/active", optionalAuthenticate, validate(v.activeQuery, "query"), c.active);
router.use(authenticate);
const manage = authorize("offer.manage");
router.get("/", manage, validate(v.listQuery, "query"), c.list);
router.post("/", manage, validate(v.createValidator), c.create);
router.patch("/:id", manage, validateId(), validate(v.updateValidator), c.update);
router.delete("/:id", manage, validateId(), c.remove);

export default router;
