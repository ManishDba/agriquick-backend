import { Router } from "express";
import validate, { validateId } from "../../../middlewares/validate.js";
import { authenticate, authorize } from "../../authentication/index.js";
import * as v from "../validations/return.validation.js";
import * as returns from "../controllers/return.controller.js";

// /api/returns  dekhna / rasid: return.view; wapsi, refund confirm, chalu-band: return.manage
// Shop: shop staff hamesha apni; platform kisi bhi shop ki (list / settings mein ?shopId=)
const router = Router();
router.use(authenticate);
const view = authorize("return.view");
const manage = authorize("return.manage");

// Shop wapsi leti hai ya nahi (shop admin apni, super admin koi bhi)
router.get("/settings", view, validate(v.settingsQuery, "query"), returns.settings);
router.patch("/settings", manage, validate(v.settingsValidator), returns.updateSettings);

// Grahak se wapsi (invoice)
router.get("/sales/sources", manage, validate(v.sourcesQuery, "query"), returns.salesSources);
router.get("/sales/source", manage, validate(v.salesSourceQuery, "query"), returns.salesSource);
router.get("/sales", view, validate(v.listQuery, "query"), returns.listSales);
router.post("/sales", manage, validate(v.salesReturnValidator), returns.createSales);
router.get("/sales/:id", view, validateId(), returns.getSales);
router.get("/sales/:id/receipt", view, validateId(), returns.salesReceipt);
router.post("/sales/:id/refund", manage, validateId(), validate(v.retryValidator), returns.retryRefund);
router.post("/sales/:id/refund/confirm", manage, validateId(), validate(v.confirmValidator), returns.confirmRefund);
router.post("/sales/:id/refund/sync", manage, validateId(), returns.syncRefund);

// Supplier ko wapsi (purchase order)
router.get("/purchases/sources", manage, validate(v.sourcesQuery, "query"), returns.purchaseSources);
router.get("/purchases/source/:id", manage, validateId(), returns.purchaseSource);
router.get("/purchases", view, validate(v.listQuery, "query"), returns.listPurchases);
router.post("/purchases", manage, validate(v.purchaseReturnValidator), returns.createPurchase);
router.get("/purchases/:id", view, validateId(), returns.getPurchase);
router.get("/purchases/:id/receipt", view, validateId(), returns.purchaseReceipt);

export default router;
