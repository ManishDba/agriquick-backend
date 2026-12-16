import { UniqueConstraintError } from "sequelize";
import sequelize from "../../../config/db.js";
import AppError from "../../../core/AppError.js";
import { savePrivateFile, readPrivateFile, removeFile } from "../../../core/storage.js";
import { DeliveryProof, DeliveryProofFile, OrderAssignment } from "../models/index.js";
import { User, isPlatform } from "../../authentication/index.js";
import { Order } from "../../orders/index.js";
import { lockPartnerStep, applyPartnerStep } from "./tracking.service.js";
import { issueOtp, otpMatches, revealOtp, deliverOtpToCustomer, sendOtpAfterCommit } from "./deliveryOtp.js";
import { ON_THE_WAY, deliveryProofRequired, deliveryPhotoRequired, otpMaxAttempts } from "../config/delivery.options.js";

// Delivery proof & confirmation:
//   partner (delivery.update): raste mein (PICKED_UP..ARRIVING) customer ka OTP + receiver + photos / signature /
//     note / GPS (sahmati) ke saath "pahuncha" -> order DELIVERED (tracking ka wahi kadam: stock, itihaas, suchna)
//   customer: apne order ka OTP dekhe / naya maange, pahunchne ki confirmation dekhe
//   shop (order.manage / delivery.assign): apni shop ka poora proof
// Dohri confirmation nahi: lock (order, phir assignment) + delivery_proofs par unique orderId / assignmentId.
// Galat OTP ki ginti alag transaction mein (rollback se mitti nahi); OTP_MAX_ATTEMPTS ke baad band, naya OTP customer / shop.
// Files private storage mein (koi public URL nahi), sirf neeche wale API se pahunch jaanch ke baad.

const RESEND_COOLDOWN_MS = 30_000;
const notFound = () => new AppError("Order not found", 404, { code: "ORDER_NOT_FOUND" });
const proofNotFound = () => new AppError("Delivery proof not found", 404, { code: "DELIVERY_PROOF_NOT_FOUND" });
const alreadyConfirmed = () => new AppError("This delivery is already confirmed", 409, { code: "DELIVERY_ALREADY_CONFIRMED" });
const fieldError = (message, status, code, field, params) => {
  const err = new AppError(message, status, { code, params });
  err.details = { [field]: code };
  return err;
};
const isPartner = (actor) => actor.role.scope === "shop" && actor.permissions.includes("delivery.update");
const isShopViewer = (actor) => actor.role.scope === "shop" && (actor.permissions.includes("order.manage") || actor.permissions.includes("delivery.assign"));
const num = (v) => (v === null || v === undefined ? null : Number(v));

// ---------- partner: confirm ----------
/** Pehla kadam: OTP jaancho (apni transaction). Galat -> ginti badhao aur commit; { wrong, remaining } */
const checkOtp = async (assignmentId, otp) =>
  sequelize.transaction(async (transaction) => {
    const a = await OrderAssignment.findByPk(assignmentId, { lock: transaction.LOCK.UPDATE, transaction });
    if (a.status === "COMPLETED" || a.deliveryStatus === "DELIVERED") throw alreadyConfirmed();
    if (a.status !== "ACCEPTED") throw new AppError("Accept this delivery first", 409, { code: "ASSIGNMENT_NOT_ACCEPTED", params: { status: a.status } });
    if (!ON_THE_WAY.includes(a.deliveryStatus)) {
      throw new AppError("Pick up the order first", 409, { code: "DELIVERY_STATUS_NOT_ALLOWED", params: { from: a.deliveryStatus, to: "DELIVERED" } });
    }
    if (!a.otpCipher) {
      if (!deliveryProofRequired()) return { verified: false }; // OTP band (jaanch / chhoti dukaan)
      throw new AppError("The customer has no delivery OTP yet. Ask them to open the app.", 409, { code: "DELIVERY_OTP_NOT_AVAILABLE" });
    }
    const max = otpMaxAttempts();
    if (a.otpAttempts >= max) throw new AppError("Too many wrong OTPs. Ask the customer for a new OTP.", 429, { code: "DELIVERY_OTP_LOCKED" });
    if (otpMatches(a, otp)) return { verified: true };
    await a.update({ otpAttempts: a.otpAttempts + 1 }, { transaction });
    return { wrong: true, remaining: max - a.otpAttempts };
  });

/**
 * Partner: delivery confirm. Kram: OTP -> files (private storage, transaction ke bahar) -> ek transaction mein
 * lock + dobara jaanch (OTP beech mein badla? pehle se confirm?) + proof + files + "pahuncha" kadam.
 * Kuch bhi fail -> save ki hui files hata do.
 */
export const confirmDelivery = async (actor, assignmentId, data, images = {}) => {
  if (!isPartner(actor)) throw new AppError("You do not have permission to do this", 403, { code: "PERMISSION_DENIED" });
  const photos = images.photos || [];
  const signature = images.signature?.[0] || null;
  if (deliveryPhotoRequired() && !photos.length) throw fieldError("Add a delivery photo", 400, "PHOTO_REQUIRED", "photos");

  const found = await OrderAssignment.findOne({ where: { id: assignmentId, partnerId: actor.id }, attributes: ["id", "orderId"] });
  if (!found) throw new AppError("Assignment not found", 404, { code: "ASSIGNMENT_NOT_FOUND" });
  if (await DeliveryProof.count({ where: { orderId: found.orderId } })) throw alreadyConfirmed();

  const otp = await checkOtp(found.id, data.otp);
  if (otp.wrong) throw fieldError("Wrong OTP", 400, "DELIVERY_OTP_WRONG", "otp", { remaining: otp.remaining });

  const saved = [];
  try {
    const folder = `delivery-proofs/${found.orderId}`;
    for (const p of photos) saved.push({ kind: "photo", ext: p.ext, size: p.size, ...(await savePrivateFile(p.buffer, { folder, ext: p.ext })) });
    if (signature) saved.push({ kind: "signature", ext: signature.ext, size: signature.size, ...(await savePrivateFile(signature.buffer, { folder, ext: signature.ext })) });

    await sequelize.transaction(async (transaction) => {
      let locked;
      try {
        locked = await lockPartnerStep(actor, found.id, "DELIVERED", transaction);
      } catch (err) {
        if (await DeliveryProof.count({ where: { orderId: found.orderId }, transaction })) throw alreadyConfirmed();
        throw err;
      }
      const { order, assignment } = locked;
      // Beech mein customer ne naya OTP liya ho to purana nahi chalega
      if (otp.verified && !otpMatches(assignment, data.otp)) throw fieldError("Wrong OTP", 400, "DELIVERY_OTP_WRONG", "otp", { remaining: otpMaxAttempts() - assignment.otpAttempts });

      const now = new Date();
      const proof = await DeliveryProof.create(
        {
          orderId: order.id,
          assignmentId: assignment.id,
          shopId: order.shopId,
          partnerId: actor.id,
          otpVerified: Boolean(otp.verified),
          receiverName: data.receiverName,
          receiverRelation: data.receiverRelation,
          receiverPhone: data.receiverPhone,
          note: data.note,
          deliveredAt: now,
          deviceTime: data.deviceTime,
          lat: data.point?.lat ?? null,
          lng: data.point?.lng ?? null,
          accuracy: data.point?.accuracy ?? null,
          locationConsentAt: data.point ? now : null,
        },
        { transaction }
      );
      if (saved.length) await DeliveryProofFile.bulkCreate(saved.map((f) => ({ proofId: proof.id, kind: f.kind, fileKey: f.key, ext: f.ext, size: f.size })), { transaction });
      const note = [`Received by ${data.receiverName} (${data.receiverRelation.toLowerCase()})`, data.note].filter(Boolean).join(". ");
      await applyPartnerStep({ actor, order, assignment, status: "DELIVERED", note, reason: null, point: data.point }, transaction);
    });
  } catch (err) {
    for (const f of saved) await removeFile(f.key);
    if (err instanceof UniqueConstraintError) throw alreadyConfirmed();
    throw err;
  }
  return getProof(actor, found.orderId);
};

// ---------- OTP: customer / shop ----------
const ordersWhere = (actor) => {
  if (isPlatform(actor)) return {};
  if (actor.role.scope === "self") return { customerId: actor.id };
  if (isShopViewer(actor)) return { shopId: actor.shopId };
  return null;
};

/** Chal rahi (raste mein) delivery ka assignment, LOCK ke saath */
const activeOnTheWay = async (actor, orderId, transaction) => {
  const where = ordersWhere(actor);
  if (!where) throw notFound();
  const order = await Order.findOne({ where: { ...where, id: orderId }, lock: transaction.LOCK.UPDATE, transaction });
  if (!order) throw notFound();
  const assignment = await OrderAssignment.findOne({ where: { orderId: order.id, status: "ACCEPTED" }, lock: transaction.LOCK.UPDATE, transaction });
  if (!assignment || !ON_THE_WAY.includes(assignment.deliveryStatus)) {
    throw new AppError("The order is not out for delivery", 409, { code: "DELIVERY_NOT_ON_THE_WAY" });
  }
  return { order, assignment };
};

const tooSoon = (since) => {
  const wait = since ? RESEND_COOLDOWN_MS - (Date.now() - since) : 0;
  if (wait > 0) throw new AppError("Please wait before asking for a new OTP", 429, { code: "DELIVERY_OTP_TOO_SOON", params: { seconds: Math.ceil(wait / 1000) } });
};

/**
 * Naya OTP (purana band, galat koshish 0) + customer ko SMS / email. Customer ko response mein bhi code milta hai;
 * shop ko nahi (shop partner ko OTP de kar customer ki jaanch na chhod sake). 30 sec mein ek baar.
 */
export const regenerateOtp = async (actor, orderId) => {
  if (!deliveryProofRequired()) throw new AppError("Delivery OTP is turned off", 409, { code: "DELIVERY_OTP_OFF" });
  const code = await sequelize.transaction(async (transaction) => {
    const { order, assignment } = await activeOnTheWay(actor, orderId, transaction);
    tooSoon(assignment.otpGeneratedAt);
    const fresh = await issueOtp(assignment, transaction);
    sendOtpAfterCommit({ order, assignment, code: fresh }, transaction);
    return fresh;
  });
  return actor.role.scope === "self" ? { otp: code, regenerated: true } : { regenerated: true };
};

/**
 * Partner: customer ke paas OTP nahi pahuncha -> wahi OTP dobara customer ko (SMS / WhatsApp / email).
 * Code partner ko kabhi nahi; galat koshishein reset nahi (band OTP sirf customer / shop naya banate hain). 30 sec mein ek baar.
 */
export const resendOtpToCustomer = async (actor, assignmentId) => {
  if (!isPartner(actor)) throw new AppError("You do not have permission to do this", 403, { code: "PERMISSION_DENIED" });
  if (!deliveryProofRequired()) throw new AppError("Delivery OTP is turned off", 409, { code: "DELIVERY_OTP_OFF" });
  const job = await sequelize.transaction(async (transaction) => {
    const assignment = await OrderAssignment.findOne({ where: { id: assignmentId, partnerId: actor.id }, lock: transaction.LOCK.UPDATE, transaction });
    if (!assignment) throw new AppError("Assignment not found", 404, { code: "ASSIGNMENT_NOT_FOUND" });
    if (assignment.status !== "ACCEPTED" || !ON_THE_WAY.includes(assignment.deliveryStatus)) {
      throw new AppError("The order is not out for delivery", 409, { code: "DELIVERY_NOT_ON_THE_WAY" });
    }
    if (assignment.otpAttempts >= otpMaxAttempts()) throw new AppError("Too many wrong OTPs. Ask the customer for a new OTP.", 429, { code: "DELIVERY_OTP_LOCKED" });
    tooSoon(assignment.otpSentAt || assignment.otpGeneratedAt);
    const code = revealOtp(assignment) || (await issueOtp(assignment, transaction));
    await assignment.update({ otpSentAt: new Date() }, { transaction }); // jagah pakki: do click = ek SMS
    const order = await Order.findByPk(assignment.orderId, { attributes: ["id", "orderNumber", "shopId", "customerId", "contactPhone"], transaction });
    return { order, assignment, code };
  });
  const sent = await deliverOtpToCustomer(job);
  if (!sent) throw new AppError("Could not send the OTP. Ask the customer to open the AgriQuick app.", 502, { code: "DELIVERY_OTP_SEND_FAILED" });
  return { sent: true, via: sent.via, destination: sent.destination };
};

// ---------- proof dekhna ----------
/** Kaun: customer (apna order), shop (apni shop), platform, partner (jisne pahunchaya). role wapas. */
const loadProof = async (actor, orderId) => {
  const proof = await DeliveryProof.findOne({
    where: { orderId },
    include: [
      { model: DeliveryProofFile, as: "files", attributes: ["id", "kind", "ext", "size", "fileKey"] },
      { model: User, as: "partner", attributes: ["id", "name", "phone"] },
      { model: Order, as: "order", attributes: ["id", "orderNumber", "shopId", "customerId", "status"] },
    ],
    order: [[{ model: DeliveryProofFile, as: "files" }, "id", "ASC"]],
  });
  let role = null;
  if (isPlatform(actor)) role = "shop";
  else if (actor.role.scope === "self") role = proof?.order.customerId === actor.id ? "customer" : null;
  else if (isShopViewer(actor)) role = proof?.order.shopId === actor.shopId ? "shop" : null;
  else if (isPartner(actor)) role = proof?.partnerId === actor.id ? "partner" : null;
  if (!proof || !role) {
    // Order dikhta hai par proof nahi -> saaf "proof nahi"; order hi nahi dikhta -> 404 order
    const where = ordersWhere(actor);
    if (where && (await Order.count({ where: { ...where, id: orderId } }))) throw proofNotFound();
    throw notFound();
  }
  return { proof, role };
};

const serialize = (p, role) => ({
  id: p.id,
  orderId: p.orderId,
  orderNumber: p.order.orderNumber,
  deliveredAt: p.deliveredAt,
  otpVerified: p.otpVerified,
  receiver: { name: p.receiverName, relation: p.receiverRelation, phone: role === "customer" ? null : p.receiverPhone },
  note: p.note,
  partner: p.partner ? { id: p.partner.id, name: p.partner.name, phone: role === "customer" ? null : p.partner.phone } : null,
  // GPS + phone ka samay: sirf shop / partner (customer ko apni hi jagah dikhane ki zaroorat nahi)
  ...(role === "customer" ? {} : { deviceTime: p.deviceTime, location: p.lat !== null ? { lat: num(p.lat), lng: num(p.lng), accuracy: p.accuracy, consentAt: p.locationConsentAt } : null }),
  files: (p.files || []).map((f) => ({ id: f.id, kind: f.kind, ext: f.ext, size: f.size })),
  viewer: role,
});

export const getProof = async (actor, orderId) => {
  const { proof, role } = await loadProof(actor, orderId);
  return serialize(proof, role);
};

const MIME = { png: "image/png", jpg: "image/jpeg", webp: "image/webp" };

/** Proof ki file (photo / signature): wahi pahunch, phir private storage se */
export const readProofFile = async (actor, orderId, fileId) => {
  const { proof } = await loadProof(actor, orderId);
  const file = proof.files.find((f) => f.id === Number(fileId));
  if (!file) throw new AppError("File not found", 404, { code: "FILE_NOT_FOUND" });
  return { buffer: await readPrivateFile(file.fileKey), mime: MIME[file.ext] || "application/octet-stream", name: `${proof.order.orderNumber}-${file.kind}-${file.id}.${file.ext}` };
};

/** Tests / safai: order ki proof files storage se hatao (DB rows CASCADE se) */
export const removeProofFiles = async (where) => {
  const files = await DeliveryProofFile.findAll({ include: [{ model: DeliveryProof, as: "proof", attributes: [], where, required: true }], attributes: ["fileKey"] });
  for (const f of files) await removeFile(f.fileKey);
  return files.length;
};
