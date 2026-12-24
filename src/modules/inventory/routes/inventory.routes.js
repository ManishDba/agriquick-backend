import { Router } from "express";
import validate, { validateId } from "../../../middlewares/validate.js";
import { authenticate, authorize } from "../../authentication/index.js";
import * as v from "../validations/inventory.validation.js";
import * as inventory from "../controllers/inventory.controller.js";

// /api/inventory  dekhna: inventory.view; stock badalna/min level/settings: inventory.manage
// Shop: shop admin ki apne aap; platform admin ?shopId= (GET) / body.shopId (POST, PATCH, PUT) deta hai.
const router = Router();
router.use(authenticate);

const view = authorize("inventory.view");
const manage = authorize("inventory.manage");

router.get("/stock", view, validate(v.listStockQueryValidator, "query"), inventory.list);
router.get("/summary", view, validate(v.shopQueryValidator, "query"), inventory.summary);
router.get("/stock/:variantId", view, validateId("variantId"), validate(v.shopQueryValidator, "query"), inventory.get);
router.post("/stock/:variantId/movements", manage, validateId("variantId"), validate(v.movementValidator), inventory.move);
router.patch("/stock/:variantId/min-stock", manage, validateId("variantId"), validate(v.minStockValidator), inventory.setMinStock);
// Batches + expiry
router.get("/batches", view, validate(v.listBatchesQueryValidator, "query"), inventory.batches);
router.get("/batches/summary", view, validate(v.shopQueryValidator, "query"), inventory.batchSummary);
router.post("/stock/:variantId/batches", manage, validateId("variantId"), validate(v.createBatchValidator), inventory.createBatch);
router.patch("/batches/:batchId", manage, validateId("batchId"), validate(v.updateBatchValidator), inventory.updateBatch);

router.get("/movements", view, validate(v.listMovementsQueryValidator, "query"), inventory.movements);
router.get("/settings", view, validate(v.shopQueryValidator, "query"), inventory.getSettings);
router.put("/settings", manage, validate(v.settingsValidator), inventory.updateSettings);

export default router;
