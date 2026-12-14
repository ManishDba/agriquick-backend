import { Router } from "express";
import validate, { validateId } from "../../../middlewares/validate.js";
import { authenticate, authorize } from "../../authentication/index.js";
import * as v from "../validations/payment.validation.js";
import * as payments from "../controllers/payment.controller.js";

// /api/payments
//   webhook: login nahi (gateway signature)
//   dekhna / receipt: payment.view (customer apne, shop admin apni shop ke)
//   darj karna / refund: payment.manage      online pay (customer): order.create
const router = Router();

router.post("/webhook/:gateway", payments.webhook);

router.use(authenticate);
router.get("/config", payments.config);
router.get("/", authorize("payment.view"), validate(v.listQuery, "query"), payments.list);
router.get("/order/:orderId", authorize("payment.view"), validateId("orderId"), payments.forOrder);
router.post("/", authorize("payment.manage"), validate(v.recordValidator), payments.record);

router.post("/online", authorize("order.create"), validate(v.onlineStartValidator), payments.onlineStart);
router.post("/online/verify", authorize("order.create"), validate(v.onlineVerifyValidator), payments.onlineVerify);
router.post("/online/mock-complete", authorize("order.create"), validate(v.mockValidator), payments.mockComplete);

router.get("/:id", authorize("payment.view"), validateId(), payments.get);
router.get("/:id/receipt", authorize("payment.view"), validateId(), payments.receipt);
router.post("/:id/refund", authorize("payment.manage"), validateId(), validate(v.refundValidator), payments.refund);
router.post("/:id/fail", authorize("order.create"), validateId(), validate(v.failValidator), payments.onlineFail);

export default router;
