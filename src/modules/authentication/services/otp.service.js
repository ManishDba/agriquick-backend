import crypto from "node:crypto";
import { Op } from "sequelize";
import { OtpCode } from "../models/index.js";
import { authConfig } from "../config/auth.config.js";
import AppError from "../../../core/AppError.js";

const { otp: cfg } = authConfig;

// OTP ka HMAC hash. identifier + channel saath mein, taaki ek ka hash
// doosre email ke liye kaam na aaye.
const hashOtp = (code, identifier, channel) =>
  crypto
    .createHmac("sha256", cfg.secret)
    .update(`${channel}:${identifier}:${code}`)
    .digest("hex");

const safeEqual = (a, b) => {
  const bufA = Buffer.from(a, "hex");
  const bufB = Buffer.from(b, "hex");
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
};

// Cryptographically secure 6 digit OTP (Math.random nahi)
const generateCode = () =>
  crypto.randomInt(0, 10 ** cfg.length).toString().padStart(cfg.length, "0");

/**
 * Naya OTP banata hai. Limits check karta hai:
 *  - resend cooldown (60s)
 *  - ek ghante mein max sends
 * Plain OTP sirf return hota hai taaki sender bhej sake. DB mein sirf hash.
 */
export const createOtp = async ({ identifier, channel, purpose = "login", ip }) => {
  const now = Date.now();
  const where = { identifier, channel, purpose };

  const last = await OtpCode.findOne({ where, order: [["createdAt", "DESC"]] });
  if (last) {
    const waitMs = last.createdAt.getTime() + cfg.resendCooldownSeconds * 1000 - now;
    if (waitMs > 0) {
      const seconds = Math.ceil(waitMs / 1000);
      throw new AppError(`You can request a new OTP in ${seconds} seconds`, 429, {
        code: "OTP_COOLDOWN",
        params: { seconds },
      });
    }
  }

  const sentLastHour = await OtpCode.count({
    where: { ...where, createdAt: { [Op.gt]: new Date(now - 60 * 60 * 1000) } },
  });
  if (sentLastHour >= cfg.maxSendsPerHour) {
    throw new AppError("Too many OTP requests. Please try again later.", 429, { code: "OTP_SEND_LIMIT" });
  }

  // Purane chalu OTP radd: hamesha sirf aakhri OTP valid
  await OtpCode.update(
    { consumedAt: new Date(now) },
    { where: { ...where, consumedAt: null } }
  );

  const code = generateCode();
  await OtpCode.create({
    ...where,
    codeHash: hashOtp(code, identifier, channel),
    expiresAt: new Date(now + cfg.expiryMinutes * 60 * 1000),
    requestIp: ip,
  });

  return { code, expiresInSeconds: cfg.expiryMinutes * 60, resendAfterSeconds: cfg.resendCooldownSeconds };
};

/**
 * OTP verify karta hai. Galat code par attempts badhte hain;
 * limit paar hone par OTP band. Sahi hone par OTP consume (dobara use nahi).
 */
export const verifyOtp = async ({ identifier, channel, code, purpose = "login" }) => {
  const record = await OtpCode.findOne({
    where: { identifier, channel, purpose, consumedAt: null },
    order: [["createdAt", "DESC"]],
  });

  const invalid = () =>
    new AppError("OTP is invalid or has expired. Please request a new one.", 400, { code: "OTP_INVALID" });
  const tooMany = () =>
    new AppError("Too many wrong attempts. Please request a new OTP.", 429, { code: "OTP_TOO_MANY_ATTEMPTS" });

  if (!record) throw invalid();
  if (record.expiresAt.getTime() < Date.now()) {
    record.consumedAt = new Date();
    await record.save();
    throw invalid();
  }
  if (record.attempts >= cfg.maxAttempts) throw tooMany();

  const ok = safeEqual(hashOtp(code, identifier, channel), record.codeHash);

  if (!ok) {
    // Atomic increment: ek saath kai requests aayein to bhi sahi gine
    await record.increment("attempts");
    await record.reload(); // DB ki asli ginti
    const left = cfg.maxAttempts - record.attempts;
    if (left <= 0) {
      record.consumedAt = new Date();
      await record.save();
      throw tooMany();
    }
    throw new AppError(`Wrong OTP. ${left} attempts left.`, 400, {
      code: "OTP_WRONG",
      params: { attemptsLeft: left },
    });
  }

  // Sirf tabhi consume karo jab abhi tak kisi aur request ne na kiya ho
  const [updated] = await OtpCode.update(
    { consumedAt: new Date() },
    { where: { id: record.id, consumedAt: null } }
  );
  if (updated === 0) throw invalid();

  return true;
};

// Purane OTP records ki safai (cron/maintenance ke liye)
export const deleteOldOtps = (olderThanHours = 24) =>
  OtpCode.destroy({
    where: { createdAt: { [Op.lt]: new Date(Date.now() - olderThanHours * 3600 * 1000) } },
  });

export { hashOtp };
