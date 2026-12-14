import * as authService from "../services/auth.service.js";
import { recordAudit } from "../../audit/services/audit.service.js";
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

/** Login ka audit: kaun, kab, IP (OTP / token kabhi nahi) */
const maskId = (v) => {
  const s = String(v || "");
  const [name, domain] = s.split("@");
  return domain ? `${name.slice(0, 2)}***@${domain}` : s.length > 4 ? `****${s.slice(-4)}` : "****";
};
const auditLogin = (user, how) => recordAudit({ action: "LOGIN", operation: "login", module: "auth", entity: "User", recordId: user.id, shopId: user.shopId ?? null, summary: `${user.name || maskId(user.email)} logged in (${how})`, actor: { id: user.id, name: user.name || maskId(user.email), role: user.role, shopId: user.shopId } });

export const devLogin = async (req, res) => {
  const { token, user } = await authService.devLogin(req.body?.email);
  await auditLogin(user, "dev login");
  res.cookie(authConfig.cookie.name, token, cookieOptions());
  res.json({ success: true, user });
};

export const requestOtp = async (req, res) => {
  const result = await authService.requestLoginOtp({ ...req.validated, ip: req.ip });
  res.json({ success: true, message: "OTP bhej diya gaya hai", ...result });
};

export const verifyOtp = async (req, res) => {
  // req.shopId: jis shop ki website/app se login hua (naye customer ki "home" shop)
  let session;
  try {
    session = await authService.verifyLoginOtp({ ...req.validated, shopId: req.shopId });
  } catch (err) {
    if (["OTP_WRONG", "OTP_INVALID", "OTP_TOO_MANY_ATTEMPTS"].includes(err.code)) {
      await recordAudit({ action: "LOGIN_FAILED", operation: "login", module: "auth", summary: `Login failed for ${maskId(req.validated.identifier)} (${err.code})`, actor: null });
    }
    throw err;
  }
  const { token, user } = session;
  await auditLogin(user, "OTP");
  res.cookie(authConfig.cookie.name, token, cookieOptions());
  // Token sirf mobile/API clients ke liye body mein bhi (browser cookie use karta hai)
  const wantsToken = req.get("x-client-type") === "mobile";
  res.json({ success: true, user, ...(wantsToken ? { token } : {}) });
};

export const me = async (req, res) => {
  res.json({ success: true, user: toPublicUser(req.user) });
};

export const logout = async (req, res) => {
  if (req.user) await recordAudit({ action: "LOGOUT", operation: "logout", module: "auth", entity: "User", recordId: req.user.id, summary: `${req.user.name || maskId(req.user.email)} logged out` });
  const { maxAge, ...opts } = cookieOptions(); // eslint-disable-line no-unused-vars
  res.clearCookie(authConfig.cookie.name, opts);
  res.json({ success: true, message: "Logout ho gaye" });
};

export const logoutAll = async (req, res) => {
  await recordAudit({ action: "LOGOUT", operation: "logout_all", module: "auth", entity: "User", recordId: req.user.id, summary: `${req.user.name || maskId(req.user.email)} logged out of all devices` });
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
