import { Router } from "express";
import validate from "../../../middlewares/validate.js";
import { authenticate, optionalAuthenticate } from "../middlewares/authenticate.js";
import { otpRequestLimiter, otpVerifyLimiter } from "../middlewares/rateLimits.js";
import * as v from "../validations/auth.validation.js";
import * as auth from "../controllers/auth.controller.js";
import { authConfig } from "../config/auth.config.js";

const router = Router();

// ---- Public: login ----
router.get("/options", auth.getOptions);
router.post("/otp/request", otpRequestLimiter, validate(v.requestOtpValidator), auth.requestOtp);
router.post("/otp/verify", otpVerifyLimiter, validate(v.verifyOtpValidator), auth.verifyOtp);

// ---- Logged-in user ----
router.get("/me", authenticate, auth.me);
router.post("/logout", optionalAuthenticate, auth.logout);
router.post("/logout-all", authenticate, auth.logoutAll);
router.patch("/me/preferences", authenticate, validate(v.preferencesValidator), auth.updatePreferences);
router.patch("/me/profile", authenticate, validate(v.profileValidator), auth.updateProfile);

// ---- SIRF development: demo accounts bina OTP (production mein ye routes bante hi nahi) ----
if (authConfig.devLogin.enabled) {
  console.warn(`[auth] DEV LOGIN chalu hai: ${authConfig.devLogin.domain} accounts bina OTP khulenge (production mein band)`);
  router.get("/dev/accounts", auth.listDemoAccounts);
  router.post("/dev/login", auth.devLogin);
}

// Users / roles / permissions ka admin kaam: access module (/api/access/*)

export default router;
