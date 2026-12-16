import { Router } from "express";
import validate, { validateId } from "../../../middlewares/validate.js";
import { imageUpload, imagesUpload } from "../../../middlewares/upload.js";
import { MAX_PROOF_PHOTOS } from "../config/delivery.options.js";
import { authenticate, authorize, authorizeAny } from "../../authentication/index.js";
import * as v from "../validations/delivery.validation.js";
import * as c from "../controllers/delivery.controller.js";

// /api/delivery
//   partners (banana, badalna, band, verify, availability, photo, itihaas): delivery.manage (platform sab, shop apni)
//   order assign / badalna / hatana, board, assign layak partners: delivery.assign
//   assignment itihaas: delivery.assign (shop) ya delivery.update (partner, apna)
//   partner khud (/me): delivery.update (kadam, live GPS sahmati + ping)
//   tracking: customer (order.view, apna), shop (delivery.assign), partner (delivery.update, jisko mila)
//   ghar ki location (drop pin): customer khud, apni marzi se
//   delivery proof: partner confirm (OTP + receiver + photos / signature, multipart); dekhna: shop (order.manage /
//   delivery.assign), customer (apna), partner (jisne pahunchaya); naya OTP: customer / shop
const router = Router();
router.use(authenticate);

const manage = authorize("delivery.manage");
router.get("/partners", manage, validate(v.listQuery, "query"), c.list);
router.post("/partners", manage, validate(v.createPartnerValidator), c.create);
router.get("/partners/:id", manage, validateId(), c.get);
router.patch("/partners/:id", manage, validateId(), validate(v.updatePartnerValidator), c.update);
router.patch("/partners/:id/status", manage, validateId(), validate(v.statusValidator), c.status);
router.patch("/partners/:id/verification", manage, validateId(), validate(v.verificationValidator), c.verification);
router.patch("/partners/:id/availability", manage, validateId(), validate(v.availabilityValidator), c.availability);
router.post("/partners/:id/photo", manage, validateId(), imageUpload("photo"), c.uploadPhoto);
router.delete("/partners/:id/photo", manage, validateId(), c.removePhoto);
router.get("/partners/:id/orders", manage, validateId(), validate(v.ordersQuery, "query"), c.orders);

const assign = authorize("delivery.assign");
router.get("/orders/:orderId/partners", assign, validateId("orderId"), c.assignable);
router.put("/orders/:orderId/partner", assign, validateId("orderId"), validate(v.assignBodyValidator), c.assign);
router.delete("/orders/:orderId/partner", assign, validateId("orderId"), validate(v.unassignQuery, "query"), c.unassign);
router.get("/assignments/board", assign, validate(v.boardQuery, "query"), c.board);
// Itihaas: shop (delivery.assign) apni shop ka, partner (delivery.update) apna
router.get("/assignments", authorizeAny("delivery.assign", "delivery.update"), validate(v.assignmentsQuery, "query"), c.assignments);
router.get("/assignments/:id", authorizeAny("delivery.assign", "delivery.update"), validateId(), c.getAssignment);

const self = authorize("delivery.update");
router.get("/me", self, c.me);
router.get("/me/orders", self, validate(v.ordersQuery, "query"), c.myOrders);
router.patch("/me/availability", self, validate(v.availabilityValidator), c.myAvailability);
router.post("/me/orders/:orderId/status", self, validateId("orderId"), validate(v.deliveryStatusValidator), c.myDelivery);
router.get("/me/assignments", self, validate(v.myAssignmentsQuery, "query"), c.myAssignments);
router.post("/me/assignments/:id/accept", self, validateId(), c.accept);
router.post("/me/assignments/:id/reject", self, validateId(), validate(v.rejectValidator), c.reject);
router.post("/me/assignments/:id/status", self, validateId(), validate(v.trackingStatusValidator), c.deliveryStatus);
router.patch("/me/location-sharing", self, validate(v.locationSharingValidator), c.locationSharing);
const proofUpload = imagesUpload([
  { name: "photos", maxCount: MAX_PROOF_PHOTOS },
  { name: "signature", maxCount: 1 },
]);
router.post("/me/assignments/:id/confirm", self, validateId(), proofUpload, validate(v.confirmDeliveryValidator), c.confirm);
router.post("/me/assignments/:id/send-otp", self, validateId(), c.resendOtp);
router.post("/me/location", self, validate(v.locationValidator), c.location);

const viewTracking = authorizeAny("order.view", "delivery.assign", "delivery.update");
router.get("/orders/:orderId/tracking", viewTracking, validateId("orderId"), c.getTracking);
router.put("/orders/:orderId/drop-location", authorize("order.view"), validateId("orderId"), validate(v.locationValidator), c.setDrop);
router.delete("/orders/:orderId/drop-location", authorize("order.view"), validateId("orderId"), c.removeDrop);
const viewProof = authorizeAny("order.view", "order.manage", "delivery.assign", "delivery.update");
router.get("/orders/:orderId/proof", viewProof, validateId("orderId"), c.getProof);
router.get("/orders/:orderId/proof/files/:fileId", viewProof, validateId("orderId"), validateId("fileId"), c.proofFile);
router.post("/orders/:orderId/delivery-otp", authorizeAny("order.view", "order.manage", "delivery.assign"), validateId("orderId"), c.regenerateOtp);

export default router;
