// Razorpay verification demo customer: DEMO_USER_EMAIL par tay OTP (DEMO_USER_OTP) se login, koi email nahi jaata.
// Sirf "email" channel, sirf jab DEMO_LOGIN_ENABLED=true. Baaki sab users ka OTP flow bilkul wahi.
// Account khud nahi banta (npm run db:seed-razorpay-demo) aur sirf CUSTOMER role ho tabhi login.

import crypto from "node:crypto";
import { User, Role } from "../models/index.js";
import { authConfig } from "../config/auth.config.js";
import { ROLE_KEYS } from "../config/rbac.defaults.js";
import AppError from "../../../core/AppError.js";

const cfg = authConfig.demoLogin;

/** Ye request demo login ki hai? (identifier pehle se normalize hona chahiye) */
export const isDemoIdentifier = (channelName, identifier) =>
  cfg.enabled && channelName === "email" && identifier === cfg.email;

/** Timing-safe tulna (OTP ka andaza response time se na lage) */
const matches = (code) => {
  const a = crypto.createHash("sha256").update(String(code)).digest();
  const b = crypto.createHash("sha256").update(cfg.otp).digest();
  return crypto.timingSafeEqual(a, b);
};

const invalidOtp = () =>
  new AppError("OTP is invalid or has expired. Please request a new one.", 400, { code: "OTP_INVALID" });

/** Step 1: kuch nahi bhejna. Response bilkul normal OTP request jaisa (OTP kabhi nahi). */
export const demoOtpRequestResponse = () => ({
  channel: "email",
  deliveredVia: "email",
  expiresInSeconds: authConfig.otp.expiryMinutes * 60,
  resendAfterSeconds: authConfig.otp.resendCooldownSeconds,
});

/** Step 2: tay OTP jaancho -> seed kiya hua CUSTOMER user. Galat role / account nahi = login nahi. */
export const verifyDemoOtp = async (code) => {
  if (!matches(code)) throw invalidOtp();

  const user = await User.findOne({
    where: { email: cfg.email },
    include: [{ model: Role, as: "role", attributes: ["key"] }],
  });
  if (!user) {
    console.error(`[auth] Demo login: ${cfg.email} account nahi hai. Chalao: npm run db:seed-razorpay-demo`);
    throw new AppError("No account found", 404, { code: "ACCOUNT_NOT_FOUND" });
  }
  if (user.role?.key !== ROLE_KEYS.CUSTOMER) {
    // Demo OTP kabhi admin / staff account nahi khol sakta
    console.error(`[auth] Demo login refused: ${cfg.email} ka role ${user.role?.key} hai (sirf CUSTOMER)`);
    throw invalidOtp();
  }
  return user;
};
