import { Router } from "express";
import validate, { validateId } from "../../../middlewares/validate.js";
import { authenticate, authorize } from "../../authentication/index.js";
import * as v from "../validations/supplier.validation.js";
import * as suppliers from "../controllers/supplier.controller.js";

// /api/suppliers  (supplier.manage). Kaunsi shop: service (platform sab, shop admin sirf apni).
// Delete nahi: PATCH /:id/status se band.
const router = Router();
router.use(authenticate, authorize("supplier.manage"));

router.get("/", validate(v.listSuppliersQueryValidator, "query"), suppliers.list);
router.get("/:id", validateId(), suppliers.get);
router.get("/:id/transactions", validateId(), validate(v.listTransactionsQueryValidator, "query"), suppliers.transactions);
router.post("/", validate(v.createSupplierValidator), suppliers.create);
router.patch("/:id", validateId(), validate(v.updateSupplierValidator), suppliers.update);
router.patch("/:id/status", validateId(), validate(v.supplierStatusValidator), suppliers.updateStatus);

export default router;
