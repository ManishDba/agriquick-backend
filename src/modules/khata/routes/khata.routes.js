import { Router } from "express";
import validate, { validateId } from "../../../middlewares/validate.js";
import { authenticate, authorize } from "../../authentication/index.js";
import * as v from "../validations/khata.validation.js";
import { onlineVerifyValidator, failValidator, mockValidator } from "../../payments/validations/payment.validation.js";
import * as khata from "../controllers/khata.controller.js";

// /api/khata
//   dekhna / statement: khata.view (customer apne, shop admin apni shop ke, platform sab)
//   online chukana: khata.view, sirf customer apna
//   khata kholna, udhar, payment, adjustment, ulti entry: khata.manage
const router = Router();
router.use(authenticate);

const view = authorize("khata.view");
const manage = authorize("khata.manage");

router.get("/summary", view, validate(v.shopQuery, "query"), khata.summary);
router.get("/customers", manage, validate(v.customersQuery, "query"), khata.customers); // khata kholne ka dropdown
router.get("/accounts", view, validate(v.listAccountsQuery, "query"), khata.list);
router.post("/accounts", manage, validate(v.createAccountValidator), khata.create);
router.get("/accounts/:id", view, validateId(), khata.get);
router.patch("/accounts/:id", manage, validateId(), validate(v.updateAccountValidator), khata.update);
router.get("/accounts/:id/entries", view, validateId(), validate(v.periodQuery, "query"), khata.entries);
router.post("/accounts/:id/entries", manage, validateId(), validate(v.entryValidator), khata.addEntry);
router.get("/accounts/:id/statement", view, validateId(), validate(v.periodQuery, "query"), khata.statement);
router.post("/entries/:entryId/reverse", manage, validateId("entryId"), validate(v.reverseValidator), khata.reverse);

// Grahak apna baaki online chukaye (service: sirf apna khata)
router.post("/accounts/:id/pay-online", view, validateId(), validate(v.payOnlineValidator), khata.payOnline);
router.post("/online/verify", view, validate(onlineVerifyValidator), khata.verifyOnline);
router.post("/online/mock-complete", view, validate(mockValidator), khata.mockOnline);
router.post("/online/:paymentId/fail", view, validateId("paymentId"), validate(failValidator), khata.failOnline);

export default router;
