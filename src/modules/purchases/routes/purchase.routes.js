import { Router } from "express";
import validate, { validateId } from "../../../middlewares/validate.js";
import { authenticate, authorize } from "../../authentication/index.js";
import * as v from "../validations/purchase.validation.js";
import * as purchases from "../controllers/purchase.controller.js";

// /api/purchases  dekhna: purchase.view; banana/badalna/maal aaya/payment/cancel: purchase.manage
// Shop: shop admin apni; platform admin banate waqt shopId deta hai (list mein ?shopId= filter).
const router = Router();
router.use(authenticate);

const view = authorize("purchase.view");
const manage = authorize("purchase.manage");

router.get("/", view, validate(v.listPurchasesQueryValidator, "query"), purchases.list);
router.get("/lookup/variants", manage, validate(v.variantLookupValidator, "query"), purchases.lookupVariants);
router.get("/:id", view, validateId(), purchases.get);
router.post("/", manage, validate(v.createPurchaseValidator), purchases.create);
router.patch("/:id", manage, validateId(), validate(v.updatePurchaseValidator), purchases.update);
router.post("/:id/order", manage, validateId(), purchases.order);
router.post("/:id/receive", manage, validateId(), validate(v.receiveValidator), purchases.receive);
router.post("/:id/cancel", manage, validateId(), validate(v.cancelValidator), purchases.cancel);
router.post("/:id/payments", manage, validateId(), validate(v.paymentValidator), purchases.pay);

export default router;
