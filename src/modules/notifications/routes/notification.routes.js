import express, { Router } from "express";
import validate, { validateId } from "../../../middlewares/validate.js";
import { authenticate, authorize } from "../../authentication/index.js";
import * as v from "../validations/notification.validation.js";
import * as c from "../controllers/notification.controller.js";

// /api/notifications
//   apni suchnayein + pasand: har login user (sirf apni, koi permission nahi)
//   templates: notification.manage + platform (super admin)
//   outbox (EMAIL / SMS / WhatsApp ka itihaas) + dobara bhejna: notification.manage (shop admin apni shop ka)
const router = Router();

// Twilio delivery report (login nahi; Twilio form-urlencoded bhejta hai, signature jaanch service mein)
router.post("/webhook/twilio", express.urlencoded({ extended: false }), c.twilioCallback);

router.use(authenticate);
router.get("/", validate(v.listQuery, "query"), c.list);
router.get("/unread-count", c.count);
router.post("/read-all", validate(v.readAllBody), c.readAll);
router.get("/preferences", c.preferences);
router.put("/preferences", validate(v.preferencesBody), c.updatePreferences);

const manage = authorize("notification.manage");
router.get("/templates", manage, c.templates);
router.put("/templates", manage, validate(v.templateBody), c.saveTemplate);
router.patch("/templates/active", manage, validate(v.templateActiveBody), c.setTemplateActive);
router.post("/templates/reset", manage, validate(v.templateResetBody), c.resetTemplate);
router.post("/templates/preview", manage, validate(v.templatePreviewBody), c.previewTemplate);
router.get("/deliveries", manage, validate(v.deliveriesQuery, "query"), c.deliveries);
router.post("/deliveries/:id/retry", manage, validateId(), c.retryDelivery);

router.post("/:id/read", validateId(), c.read);
router.post("/:id/unread", validateId(), c.unread);

export default router;
