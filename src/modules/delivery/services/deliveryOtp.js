import crypto from "node:crypto";
import { authConfig } from "../../authentication/config/auth.config.js";
import sequelize from "../../../config/db.js";
import { OrderAssignment } from "../models/index.js";
import { User, sendCodeToUser } from "../../authentication/index.js";
import { otpLength, otpMaxAttempts, deliveryProofRequired, ON_THE_WAY } from "../config/delivery.options.js";

// Delivery OTP: customer app mein dekhta hai aur saaman milne par partner ko batata hai.
// Customer ko baar-baar dikhana hai, isliye hash nahi: AES-256-GCM se encrypted (key OTP_SECRET se nikli),
// assignment id "AAD" mein -> ek row ka cipher doosri row mein kaam nahi karta. Plain OTP kabhi DB / log / suchna mein nahi.
// Customer tak: app (tracking page) + SMS / WhatsApp / email (OTP settings wale providers, "sensitive" itihaas: code save nahi).

const key = () => crypto.createHash("sha256").update(`agriquick:delivery-otp:${authConfig.otp.secret}`).digest();

const encrypt = (code, assignmentId) => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key(), iv);
  cipher.setAAD(Buffer.from(`assignment:${assignmentId}`));
  const data = Buffer.concat([cipher.update(code, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString("base64url")).join(".");
};

const decrypt = (value, assignmentId) => {
  try {
    const [iv, tag, data] = value.split(".").map((p) => Buffer.from(p, "base64url"));
    const decipher = crypto.createDecipheriv("aes-256-gcm", key(), iv);
    decipher.setAAD(Buffer.from(`assignment:${assignmentId}`));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
  } catch {
    return null; // chheda gaya / secret badla -> naya OTP banana padega
  }
};

/** Naya OTP (crypto random), galat koshish 0. Bulane wale ki transaction mein. Plain code wapas (sirf customer ko dikhane ke liye). */
export const issueOtp = async (assignment, transaction) => {
  const code = crypto.randomInt(0, 10 ** otpLength()).toString().padStart(otpLength(), "0");
  await assignment.update({ otpCipher: encrypt(code, assignment.id), otpAttempts: 0, otpGeneratedAt: new Date() }, { transaction });
  return code;
};

/** Customer ke liye plain OTP (na ho / padha na jaye to null) */
export const revealOtp = (assignment) => (assignment.otpCipher ? decrypt(assignment.otpCipher, assignment.id) : null);

/** Partner ka daala OTP sahi? (barabar samay mein tulna) */
export const otpMatches = (assignment, code) => {
  const real = revealOtp(assignment);
  if (!real || typeof code !== "string" || code.length !== real.length) return false;
  return crypto.timingSafeEqual(Buffer.from(code), Buffer.from(real));
};

/**
 * Customer ke tracking ke liye OTP ki haalat (tracking.service bulata hai). Purani chal rahi delivery
 * (is module se pehle uthayi) ka OTP na ho to abhi bana do.
 */
export const customerOtp = async (assignment) => {
  if (!deliveryProofRequired() || !assignment || assignment.status !== "ACCEPTED" || !ON_THE_WAY.includes(assignment.deliveryStatus)) return null;
  if (!assignment.otpCipher) {
    await sequelize.transaction(async (transaction) => {
      const fresh = await OrderAssignment.findByPk(assignment.id, { lock: transaction.LOCK.UPDATE, transaction });
      if (!fresh.otpCipher && fresh.status === "ACCEPTED") await issueOtp(fresh, transaction);
      Object.assign(assignment, { otpCipher: fresh.otpCipher, otpAttempts: fresh.otpAttempts, otpGeneratedAt: fresh.otpGeneratedAt });
    });
  }
  const code = revealOtp(assignment);
  return code && { code, locked: assignment.otpAttempts >= otpMaxAttempts(), generatedAt: assignment.otpGeneratedAt };
};

/**
 * OTP customer ko bhejo: order ka mobile (SMS / WhatsApp), warna account ka email. Partner ko code kabhi nahi.
 * -> { via, destination } ya null (koi raasta nahi chala)
 */
export const deliverOtpToCustomer = async ({ order, assignment, code }) => {
  const customer = order.customerId ? await User.findByPk(order.customerId, { attributes: ["id", "email", "phone", "language"] }) : null;
  const phone = order.contactPhone || customer?.phone;
  const result = await sendCodeToUser({
    shopId: order.shopId,
    targets: { sms: phone, whatsapp: phone, email: customer?.email },
    code,
    event: "delivery.otp",
    vars: { orderNumber: order.orderNumber },
    language: customer?.language,
    userId: customer?.id || null,
    label: "delivery-otp",
  });
  if (result) await OrderAssignment.update({ otpSentAt: new Date() }, { where: { id: assignment.id } });
  return result;
};

/** Transaction pakki hone ke baad bhejo (jawab nahi rukta, rollback hua to kuch nahi jaata). Fail sirf log. */
export const sendOtpAfterCommit = (args, transaction) => {
  const run = () =>
    deliverOtpToCustomer(args)
      .then((r) => !r && console.warn(`[delivery-otp] order ${args.order.id}: no SMS / WhatsApp / email channel - customer sees the OTP in the app only`))
      .catch((err) => console.error(`[delivery-otp] order ${args.order.id}:`, err.message));
  if (transaction) transaction.afterCommit(() => setImmediate(run));
  else setImmediate(run);
};
