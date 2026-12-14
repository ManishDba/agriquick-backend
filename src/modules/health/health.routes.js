import { Router } from "express";
import { getHealth, getLive } from "./health.controller.js";

const router = Router();

router.get("/", getHealth); // readiness (DB samet)
router.get("/live", getLive); // liveness

export default router;
