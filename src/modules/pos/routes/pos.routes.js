import { Router } from "express";
import validate, { validateId } from "../../../middlewares/validate.js";
import { authenticate, authorize } from "../../authentication/index.js";
import * as v from "../validations/pos.validation.js";
import * as pos from "../controllers/pos.controller.js";

// /api/pos - counter billing. Purani permissions hi: order.manage (bill) + payment.manage (paisa lena).
// Shop: shop admin ki apne aap; platform admin shopId deta hai.
const router = Router();
router.use(authenticate, authorize("order.manage"), authorize("payment.manage"));

router.get("/config", validate(v.shopQuery, "query"), pos.config);
router.get("/products", validate(v.productsQuery, "query"), pos.products);
router.get("/lookup", validate(v.lookupQuery, "query"), pos.lookup);
router.post("/barcodes", authorize("product.update"), validate(v.linkBarcodeValidator), pos.linkBarcode);
router.post("/quote", validate(v.quoteValidator), pos.quote);
router.post("/sales", validate(v.saleValidator), pos.createSale);
router.get("/sales/:orderId", validateId("orderId"), pos.getSale);

export default router;
