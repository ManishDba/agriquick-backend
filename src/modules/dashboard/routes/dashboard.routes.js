import { Router } from "express";
import validate from "../../../middlewares/validate.js";
import { authenticate } from "../../authentication/index.js";
import * as v from "../validations/dashboard.validation.js";
import * as c from "../controllers/dashboard.controller.js";

// /api/dashboard - har login user apna dashboard (role se: admin / shop / customer / delivery).
// Widget ka data wahi services dete hain jo apne scope (platform / shop / khud) jaanchti hain.
const router = Router();
router.use(authenticate);
router.get("/", validate(v.dataQuery, "query"), c.data);
router.get("/setup", c.setup); // shop admin: "shuru kaise karein" steps
router.get("/layout", c.layout);
router.put("/layout", validate(v.layoutBody), c.saveLayout);
router.delete("/layout", c.resetLayout);

export default router;
