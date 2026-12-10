import * as authService from "../services/auth.service.js";
import { toPublicUser } from "../services/userContext.service.js";
import { cookieOptions } from "../services/token.service.js";
import { listEnabledChannels } from "../channels/index.js";
import { authConfig } from "../config/auth.config.js";

// Controllers patle hain: request -> service -> response. Logic services mein.

export const getOptions = (req, res) => {
  res.json({
    success: true,
    channels: listEnabledChannels(),
    ...(authConfig.devLogin.enabled ? { devLogin: true } : {}),
  });
};

// ---- SIRF development (route tabhi lagta hai jab DEV_LOGIN=true aur production nahi) ----
export const listDemoAccounts = async (req, res) => {
  res.json({ success: true, accounts: await authService.listDemoAccounts() });
};

export const devLogin = async (req, res) => {
  const { token, user } = await authService.devLogin(req.body?.email);
  res.cookie(authConfig.cookie.name, token, cookieOptions());
  res.json({ success: true, user });
};

export const requestOtp = async (req, res) => {
  const result = await authService.requestLoginOtp({ ...req.validated, ip: req.ip });
  res.json({ success: true, message: "OTP bhej diya gaya hai", ...result });
};

export const verifyOtp = async (req, res) => {
  // req.shopId: jis shop ki website/app se login hua (naye customer ki "home" shop)
  const { token, user } = await authService.verifyLoginOtp({ ...req.validated, shopId: req.shopId });
  res.cookie(authConfig.cookie.name, token, cookieOptions());
  // Token sirf mobile/API clients ke liye body mein bhi (browser cookie use karta hai)
  const wantsToken = req.get("x-client-type") === "mobile";
  res.json({ success: true, user, ...(wantsToken ? { token } : {}) });
};

export const me = async (req, res) => {
  res.json({ success: true, user: toPublicUser(req.user) });
};

export const logout = async (req, res) => {
  const { maxAge, ...opts } = cookieOptions(); // eslint-disable-line no-unused-vars
  res.clearCookie(authConfig.cookie.name, opts);
  res.json({ success: true, message: "Logout ho gaye" });
};

export const logoutAll = async (req, res) => {
  await authService.revokeAllSessions(req.user.id);
  const { maxAge, ...opts } = cookieOptions(); // eslint-disable-line no-unused-vars
  res.clearCookie(authConfig.cookie.name, opts);
  res.json({ success: true, message: "Sab devices se logout ho gaye" });
};

export const updatePreferences = async (req, res) => {
  const user = await authService.updatePreferences(req.user.id, req.validated);
  res.json({ success: true, user });
};

export const updateProfile = async (req, res) => {
  const user = await authService.updateProfile(req.user.id, req.validated);
  res.json({ success: true, user });
};
