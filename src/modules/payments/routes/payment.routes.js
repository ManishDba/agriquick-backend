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

// Razorpay dashboard ka URL: /api/payments/razorpay/webhook (purana /webhook/razorpay bhi chalta hai)
router.post("/razorpay/webhook", payments.razorpayWebhook);
router.post("/webhook/:gateway", payments.webhook);

router.use(authenticate);
router.get("/config", payments.config);

// Shop ke bhugtan ke tareeke + apna gateway (secret encrypted, jawab mein nahi):
//   Super Admin koi bhi shop; shop staff (payment.manage) sirf apni - service jaanchti hai
router.get("/shops/:shopId/settings", authorize("payment.manage"), validateId("shopId"), payments.shopSettings);
router.put("/shops/:shopId/settings", authorize("payment.manage"), validateId("shopId"), validate(v.shopPaymentSettingsValidator), payments.saveShopSettings);
router.post("/shops/:shopId/settings/test-gateway", authorize("payment.manage"), validateId("shopId"), validate(v.shopGatewayTestValidator), payments.testShopGateway);

// Paisa lene ke khate (UPI / bank / cash counter) + account-wise hisaab
router.get("/accounts", authorize("payment.view"), validate(v.accountsQuery, "query"), payments.accounts);
router.post("/shops/:shopId/accounts", authorize("payment.manage"), validateId("shopId"), validate(v.accountCreateValidator), payments.createAccount);
router.patch("/accounts/:id", authorize("payment.manage"), validateId(), validate(v.accountUpdateValidator), payments.updateAccount);
router.delete("/accounts/:id", authorize("payment.manage"), validateId(), payments.removeAccount);
router.get("/", authorize("payment.view"), validate(v.listQuery, "query"), payments.list);
router.get("/order/:orderId", authorize("payment.view"), validateId("orderId"), payments.forOrder);
router.post("/", authorize("payment.manage"), validate(v.recordValidator), payments.record);

router.post("/online", authorize("order.create"), validate(v.onlineStartValidator), payments.onlineStart);
router.post("/online/verify", authorize("order.create"), validate(v.onlineVerifyValidator), payments.onlineVerify);
router.post("/online/mock-complete", authorize("order.create"), validate(v.mockValidator), payments.mockComplete);

router.get("/:id", authorize("payment.view"), validateId(), payments.get);
router.get("/:id/receipt", authorize("payment.view"), validateId(), payments.receipt);
router.get("/:id/webhook-events", authorize("payment.manage"), validateId(), payments.webhookEvents);
router.post("/:id/refund", authorize("payment.manage"), validateId(), validate(v.refundValidator), payments.refund);
router.post("/:id/fail", authorize("order.create"), validateId(), validate(v.failValidator), payments.onlineFail);

export default router;
