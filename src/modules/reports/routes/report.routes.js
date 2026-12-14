import { Router } from "express";
import validate, { validateId } from "../../../middlewares/validate.js";
import { authenticate, authorize } from "../../authentication/index.js";
import * as v from "../validations/report.validation.js";
import * as c from "../controllers/report.controller.js";

// /api/reports
//   reports + export: report.view (super admin sab shops / chuni shop, shop admin sirf apni)
//   kharche (expenses): expense.manage
const router = Router();
router.use(authenticate);

const view = authorize("report.view");
const manage = authorize("expense.manage");

router.get("/expenses/list", manage, validate(v.expenseListQuery, "query"), c.listExpenses);
router.post("/expenses", manage, validate(v.createExpenseValidator), c.createExpense);
router.patch("/expenses/:id", manage, validateId(), validate(v.updateExpenseValidator), c.updateExpense);
router.delete("/expenses/:id", manage, validateId(), c.deleteExpense);

router.get("/export/:report", view, validate(v.exportParams, "params"), validate(v.exportQuery, "query"), c.exportReport);
for (const name of Object.keys(c.RUNNERS)) router.get(`/${name}`, view, validate(v.reportQuery, "query"), c.run(name));

export default router;
