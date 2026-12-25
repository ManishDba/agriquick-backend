import { rateLimit } from "express-rate-limit";

// IP ke hisaab se limit (email-wise limits OTP service mein alag se hain)
const make = (limit, windowMinutes) =>
  rateLimit({
    windowMs: windowMinutes * 60 * 1000,
    limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
      success: false,
      code: "RATE_LIMITED",
      message: `Too many requests. Please try again in ${windowMinutes} minutes.`,
      params: { minutes: windowMinutes },
    },
  });

export const otpRequestLimiter = make(10, 15);
export const otpVerifyLimiter = make(20, 15);
export const googleLoginLimiter = make(20, 15);
// Super Admin: OTP settings ke "test connection / test OTP" (login ki ginti se alag)
export const otpTestLimiter = make(30, 15);
