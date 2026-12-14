import express, { Router } from "express";
import validate, { validateId } from "../../../middlewares/validate.js";
import { authenticate, authorize } from "../../authentication/index.js";
import * as v from "../validations/collections.validation.js";
import * as c from "../controllers/collections.controller.js";

// /api/collections
//   payment history (orders + khata) + PDF: payment.view (customer apni, shop admin apni shop ki)
//   dues (udhar + orders ka baaki): khata.view
//   reminders bhejna / settings: reminder.send (shop admin); reminder itihaas: khata.view (customer apne)
const router = Router();

// Twilio delivery callback (login nahi; Twilio form-urlencoded bhejta hai)
router.post("/reminders/webhook/twilio", express.urlencoded({ extended: false }), c.twilioCallback);

router.use(authenticate);
router.get("/history", authorize("payment.view"), validate(v.historyQuery, "query"), c.historyList);
router.get("/history/report", authorize("payment.view"), validate(v.historyQuery, "query"), c.historyReport);
router.get("/receipts/khata/:entryId", authorize("payment.view"), validateId("entryId"), c.khataReceipt);
router.get("/dues", authorize("khata.view"), validate(v.duesQuery, "query"), c.duesList);

router.get("/reminders", authorize("khata.view"), validate(v.remindersQuery, "query"), c.remindersList);
router.get("/reminders/settings", authorize("reminder.send"), validate(v.shopQuery, "query"), c.settings);
router.put("/reminders/settings", authorize("reminder.send"), validate(v.settingsValidator), c.saveSettings);
router.get("/reminders/preview", authorize("reminder.send"), validate(v.previewQuery, "query"), c.preview);
router.post("/reminders", authorize("reminder.send"), validate(v.sendValidator), c.send);

export default router;
