import { Router } from "express";
import validate, { validateId } from "../../../middlewares/validate.js";
import { authenticate, authorize, authorizeAny } from "../../authentication/index.js";
import * as v from "../validations/complaint.validation.js";
import * as c from "../controllers/complaint.controller.js";

// /api/complaints - customer (complaint.create): apni; shop admin (complaint.manage): apni shop ki; super admin: sab
const router = Router();
router.use(authenticate);
const any = authorizeAny("complaint.create", "complaint.manage");
router.get("/", any, validate(v.listQuery, "query"), c.list);
router.post("/", authorize("complaint.create"), validate(v.createValidator), c.create);
router.get("/:id", any, validateId(), c.get);
router.post("/:id/messages", any, validateId(), validate(v.messageValidator), c.message);
router.patch("/:id", any, validateId(), validate(v.updateValidator), c.update);

export default router;
