import * as authService from "../services/auth.service.js";
import { recordAudit } from "../../audit/services/audit.service.js";
import { toPublicUser } from "../services/userContext.service.js";
import { cookieOptions } from "../services/token.service.js";
import { getEffectiveOtpConfig, getOtpSettings, saveOtpSettings, resetShopOtpSettings, testOtpConnection, sendTestOtp } from "../services/otpConfig.service.js";
import { authConfig } from "../config/auth.config.js";

// Controllers patle hain: request -> service -> response. Logic services mein.

/** Login screen: is shop (x-shop-id) par kaunse OTP channels chalu, pehle kaunsa dikhe */
export const getOptions = async (req, res) => {
  const config = await getEffectiveOtpConfig(req.shopId);
  res.json({
    success: true,
    channels: config.enabledChannels,
    preferredChannel: config.preferredChannel,
    ...(authConfig.google.enabled ? { googleClientId: authConfig.google.clientId } : {}),
    ...(authConfig.devLogin.enabled ? { devLogin: true } : {}),
  });
};

// ---- SIRF development (route tabhi lagta hai jab DEV_LOGIN=true aur production nahi) ----
export const listDemoAccounts = async (req, res) => {
  res.json({ success: true, accounts: await authService.listDemoAccounts({ ip: req.ip }) });
};

/** Login ka audit: kaun, kab, IP (OTP / token kabhi nahi) */
const maskId = (v) => {
  const s = String(v || "");
  const [name, domain] = s.split("@");
  return domain ? `${name.slice(0, 2)}***@${domain}` : s.length > 4 ? `****${s.slice(-4)}` : "****";
};
const auditLogin = (user, how) => recordAudit({ action: "LOGIN", operation: "login", module: "auth", entity: "User", recordId: user.id, shopId: user.shopId ?? null, summary: `${user.name || maskId(user.email)} logged in (${how})`, actor: { id: user.id, name: user.name || maskId(user.email), role: user.role, shopId: user.shopId } });

export const devLogin = async (req, res) => {
  const { token, user } = await authService.devLogin({ email: req.body?.email, userId: req.body?.userId }, { ip: req.ip });
  await auditLogin(user, "dev login");
  res.cookie(authConfig.cookie.name, token, cookieOptions());
  res.json({ success: true, user });
};

/** Login pura: cookie + user. Token sirf mobile/API clients ke liye body mein bhi (browser cookie use karta hai) */
const sendSession = (req, res, { token, user }) => {
  res.cookie(authConfig.cookie.name, token, cookieOptions());
  const wantsToken = req.get("x-client-type") === "mobile";
  res.json({ success: true, user, ...(wantsToken ? { token } : {}) });
};

export const googleLogin = async (req, res) => {
  const session = await authService.googleLogin({ ...req.validated, shopId: req.shopId });
  await auditLogin(session.user, "Google");
  sendSession(req, res, session);
};

export const requestOtp = async (req, res) => {
  const result = await authService.requestLoginOtp({ ...req.validated, ip: req.ip, shopId: req.shopId });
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
  await auditLogin(session.user, "OTP");
  sendSession(req, res, session);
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

// ---------- OTP settings (sirf SUPER_ADMIN; route par requireSuperAdmin) ----------
// Secrets jawab mein kabhi nahi: sirf "saved ••••1234". Badlaav audit log mein (model hook, secret "[REDACTED]").
export const otpSettings = async (req, res) => {
  res.json({ success: true, ...(await getOtpSettings(req.validated.shopId)) });
};

export const saveOtpSettingsHandler = async (req, res) => {
  res.json({ success: true, ...(await saveOtpSettings(req.user, req.validated)) });
};

export const resetShopOtp = async (req, res) => {
  res.json({ success: true, ...(await resetShopOtpSettings(req.params.shopId)) });
};

export const testOtpConnectionHandler = async (req, res) => {
  const result = await testOtpConnection(req.validated);
  await recordAudit({ action: "UPDATE", operation: "otp_test_connection", module: "auth", entity: "OtpSetting", shopId: req.validated.shopId, summary: `OTP ${req.validated.channel} connection test (${result.provider || "none"}): ${result.ok ? "ok" : "failed"}` });
  res.json({ success: true, result });
};

export const sendTestOtpHandler = async (req, res) => {
  const result = await sendTestOtp(req.user, req.validated);
  await recordAudit({ action: "UPDATE", operation: "otp_test_send", module: "auth", entity: "OtpSetting", shopId: req.validated.shopId, summary: `Test OTP sent via ${req.validated.channel} (${result.provider}) to ${result.to}` });
  res.json({ success: true, result });
};
