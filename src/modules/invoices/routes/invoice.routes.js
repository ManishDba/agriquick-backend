import { Router } from "express";
import validate, { validateId } from "../../../middlewares/validate.js";
import { authenticate, authorize } from "../../authentication/index.js";
import * as v from "../validations/invoice.validation.js";
import * as invoices from "../controllers/invoice.controller.js";

// /api/invoices
//   dekhna / PDF: invoice.view (customer apne, shop admin apni shop ke, platform sab)
//   filter ke sab bill ek PDF mein: shop admin / platform (/pdf ko /:id se pehle rakho)
//   purane order ka bill banana: invoice.manage (naye order ka bill CONFIRMED par apne aap)
const router = Router();
router.use(authenticate);

router.get("/", authorize("invoice.view"), validate(v.listInvoicesQuery, "query"), invoices.list);
router.post("/", authorize("invoice.manage"), validate(v.generateValidator), invoices.generate);
router.get("/pdf", authorize("invoice.view"), validate(v.bulkPdfQuery, "query"), invoices.bulkPdf);
router.get("/order/:orderId", authorize("invoice.view"), validateId("orderId"), invoices.byOrder);
router.get("/:id", authorize("invoice.view"), validateId(), invoices.get);
router.get("/:id/pdf", authorize("invoice.view"), validateId(), validate(v.pdfQuery, "query"), invoices.pdf);

export default router;
