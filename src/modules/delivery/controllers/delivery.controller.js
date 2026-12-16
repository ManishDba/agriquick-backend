import * as partners from "../services/partner.service.js";
import * as assignment from "../services/assignment.service.js";
import * as tracking from "../services/tracking.service.js";
import * as proof from "../services/proof.service.js";

const send = (res, partner, status = 200) => res.status(status).json({ success: true, partner });

export const list = async (req, res) => res.json({ success: true, ...(await partners.listPartners(req.user, req.validated)) });
export const get = async (req, res) => send(res, await partners.getPartner(req.user, req.params.id));
export const create = async (req, res) => send(res, await partners.createPartner(req.user, req.validated), 201);
export const update = async (req, res) => send(res, await partners.updatePartner(req.user, req.params.id, req.validated));
export const status = async (req, res) => send(res, await partners.setPartnerStatus(req.user, req.params.id, req.validated));
export const verification = async (req, res) => send(res, await partners.setVerification(req.user, req.params.id, req.validated));
export const availability = async (req, res) => send(res, await partners.setAvailability(req.user, req.params.id, req.validated));
export const uploadPhoto = async (req, res) => send(res, await partners.uploadPhoto(req.user, req.params.id, req.image));
export const removePhoto = async (req, res) => send(res, await partners.removePhoto(req.user, req.params.id));
export const orders = async (req, res) => res.json({ success: true, ...(await partners.listPartnerOrders(req.user, req.params.id, req.validated)) });

export const assignable = async (req, res) => res.json({ success: true, partners: await assignment.assignableFor(req.user, req.params.orderId) });
export const assign = async (req, res) => res.json({ success: true, assignment: await assignment.assignOrder(req.user, req.params.orderId, req.validated) });
export const unassign = async (req, res) => res.json({ success: true, ...(await assignment.unassignOrder(req.user, req.params.orderId, req.validated)) });
export const board = async (req, res) => res.json({ success: true, board: await assignment.getBoard(req.user, req.validated) });
export const assignments = async (req, res) => res.json({ success: true, ...(await assignment.listAssignments(req.user, req.validated)) });
export const getAssignment = async (req, res) => res.json({ success: true, assignment: await assignment.getAssignment(req.user, req.params.id) });
export const myAssignments = async (req, res) => res.json({ success: true, assignments: await assignment.myAssignments(req.user, req.validated) });
export const accept = async (req, res) => res.json({ success: true, assignment: await assignment.acceptAssignment(req.user, req.params.id) });
export const reject = async (req, res) => res.json({ success: true, assignment: await assignment.rejectAssignment(req.user, req.params.id, req.validated) });

export const me = async (req, res) => send(res, await assignment.myProfile(req.user));
export const myOrders = async (req, res) => res.json({ success: true, ...(await assignment.myOrders(req.user, req.validated)) });
export const myAvailability = async (req, res) => send(res, await assignment.setMyAvailability(req.user, req.validated));
export const myDelivery = async (req, res) => res.json({ success: true, order: await tracking.updateMyOrderDelivery(req.user, req.params.orderId, req.validated) });

// tracking
export const deliveryStatus = async (req, res) => res.json({ success: true, tracking: await tracking.updateDeliveryStatus(req.user, req.params.id, req.validated) });
export const locationSharing = async (req, res) => send(res, await tracking.setLocationSharing(req.user, req.validated));
export const location = async (req, res) => res.json({ success: true, ...(await tracking.recordLocation(req.user, req.validated)) });
export const getTracking = async (req, res) => res.json({ success: true, tracking: await tracking.getTracking(req.user, req.params.orderId) });
export const setDrop = async (req, res) => res.json({ success: true, tracking: await tracking.setDropLocation(req.user, req.params.orderId, req.validated) });
export const removeDrop = async (req, res) => res.json({ success: true, tracking: await tracking.removeDropLocation(req.user, req.params.orderId) });

// delivery proof
export const confirm = async (req, res) => res.status(201).json({ success: true, proof: await proof.confirmDelivery(req.user, req.params.id, req.validated, req.images) });
export const getProof = async (req, res) => res.json({ success: true, proof: await proof.getProof(req.user, req.params.orderId) });
export const regenerateOtp = async (req, res) => res.json({ success: true, ...(await proof.regenerateOtp(req.user, req.params.orderId)) });
export const resendOtp = async (req, res) => res.json({ success: true, ...(await proof.resendOtpToCustomer(req.user, req.params.id)) });
/** Proof ki photo / signature: sirf pahunch jaanch ke baad, cache nahi, browser type na badle */
export const proofFile = async (req, res) => {
  const file = await proof.readProofFile(req.user, req.params.orderId, req.params.fileId);
  res.set({
    "Content-Type": file.mime,
    "Content-Disposition": `inline; filename="${file.name}"`,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'",
  });
  res.send(file.buffer);
};
