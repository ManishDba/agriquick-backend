import { Router } from "express";
import validate, { validateId } from "../../../middlewares/validate.js";
import { authenticate } from "../../authentication/index.js";
import * as v from "../validations/notification.validation.js";
import * as c from "../controllers/notification.controller.js";

// /api/notifications - har login user apni suchnayein (koi permission nahi chahiye, sirf apni)
const router = Router();
router.use(authenticate);
router.get("/", validate(v.listQuery, "query"), c.list);
router.get("/unread-count", c.count);
router.post("/read-all", c.readAll);
router.post("/:id/read", validateId(), c.read);

export default router;
