import { Router } from "express";
import validate, { validateId } from "../../../middlewares/validate.js";
import { authenticate, optionalAuthenticate } from "../middlewares/authenticate.js";
import { requireSuperAdmin } from "../middlewares/requireSuperAdmin.js";
import { otpRequestLimiter, otpVerifyLimiter, otpTestLimiter, googleLoginLimiter } from "../middlewares/rateLimits.js";
import * as v from "../validations/auth.validation.js";
import * as auth from "../controllers/auth.controller.js";
import { authConfig } from "../config/auth.config.js";

const router = Router();

// ---- Public: login ----
router.get("/options", auth.getOptions);
router.post("/otp/request", otpRequestLimiter, validate(v.requestOtpValidator), auth.requestOtp);
router.post("/otp/verify", otpVerifyLimiter, validate(v.verifyOtpValidator), auth.verifyOtp);
router.post("/google", googleLoginLimiter, validate(v.googleLoginValidator), auth.googleLogin); // sirf CUSTOMER

// ---- Logged-in user ----
router.get("/me", authenticate, auth.me);
router.post("/logout", optionalAuthenticate, auth.logout);
router.post("/logout-all", authenticate, auth.logoutAll);
router.patch("/me/preferences", authenticate, validate(v.preferencesValidator), auth.updatePreferences);
router.patch("/me/profile", authenticate, validate(v.profileValidator), auth.updateProfile);

// ---- OTP settings: sirf SUPER_ADMIN (global + shop-wise; credentials encrypted, jawab mein kabhi nahi) ----
router.get("/otp-settings", ...requireSuperAdmin, validate(v.otpSettingsQuery, "query"), auth.otpSettings);
router.put("/otp-settings", ...requireSuperAdmin, validate(v.otpSettingsValidator), auth.saveOtpSettingsHandler);
router.delete("/otp-settings/shops/:shopId", ...requireSuperAdmin, validateId("shopId"), auth.resetShopOtp);
router.post("/otp-settings/test-connection", ...requireSuperAdmin, otpTestLimiter, validate(v.otpTestConnectionValidator), auth.testOtpConnectionHandler);
router.post("/otp-settings/test-otp", ...requireSuperAdmin, otpTestLimiter, validate(v.otpTestSendValidator), auth.sendTestOtpHandler);

// ---- SIRF development: demo accounts bina OTP (production mein ye routes bante hi nahi) ----
if (authConfig.devLogin.enabled) {
  console.warn(`[auth] DEV LOGIN chalu hai: ${authConfig.devLogin.domain} accounts + localhost se saare accounts bina OTP (production mein band)`);
  router.get("/dev/accounts", auth.listDemoAccounts);
  router.post("/dev/login", auth.devLogin);
}

if (authConfig.google.misconfigured) {
  console.error("[auth] GOOGLE_CLIENT_ID sahi nahi (.apps.googleusercontent.com par khatam hona chahiye) - Google login BAND");
}

// ---- Razorpay verification demo customer (DEMO_LOGIN_ENABLED): sirf yaad dilana, route alag nahi ----
if (authConfig.demoLogin.misconfigured) {
  console.error("[auth] DEMO_LOGIN_ENABLED=true par DEMO_USER_EMAIL / DEMO_USER_OTP (6 ank) sahi nahi - demo login BAND");
} else if (authConfig.demoLogin.enabled) {
  console.warn(`[auth] DEMO LOGIN chalu hai: ${authConfig.demoLogin.email} tay OTP se (CUSTOMER). Verification ke baad DEMO_LOGIN_ENABLED=false karo.`);
}

// Users / roles / permissions ka admin kaam: access module (/api/access/*)

export default router;
