import { Op } from "sequelize";
import { User, Role, OtpCode } from "../models/index.js";
import Shop from "../../shops/models/shop.model.js"; // seedha model (shops/index.js se import cycle na bane)
import { getChannel } from "../channels/index.js";
import { createOtp, verifyOtp } from "./otp.service.js";
import { signAccessToken } from "./token.service.js";
import { loadUserContext, toPublicUser } from "./userContext.service.js";
import { SELF_SIGNUP_ROLE } from "../config/rbac.defaults.js";
import { authConfig } from "../config/auth.config.js";
import { assertShopActive } from "./access.service.js";
import AppError from "../../../core/AppError.js";

const allowSelfSignup = () => (process.env.AUTH_ALLOW_SIGNUP || "true").toLowerCase() === "true";

const resolveChannel = (channelName, rawIdentifier) => {
  const channel = getChannel(channelName);
  if (!channel) {
    throw new AppError("This login method is not available", 400, { code: "CHANNEL_UNAVAILABLE" });
  }

  const identifier = channel.normalize(rawIdentifier);
  if (!channel.isValidIdentifier(identifier)) {
    const code = channel.name === "email" ? "EMAIL_INVALID" : "PHONE_INVALID";
    throw new AppError("Please enter a valid identifier", 400, { code });
  }
  return { channel, identifier };
};

const findUser = (channel, identifier) =>
  User.findOne({ where: { [channel.userField]: identifier } });

const assertActive = (user) => {
  if (user && user.status !== "active") {
    throw new AppError("Your account is not active. Please contact support.", 403, { code: "ACCOUNT_INACTIVE" });
  }
};

const noAccount = () => new AppError("No account found", 404, { code: "ACCOUNT_NOT_FOUND" });

/** Step 1: OTP bhejna. language = email kis bhasha mein jaye (user ki pasand pehle) */
export const requestLoginOtp = async ({ channel: channelName = "email", identifier: raw, ip, language }) => {
  const { channel, identifier } = resolveChannel(channelName, raw);

  const user = await findUser(channel, identifier);
  assertActive(user);
  if (!user && !allowSelfSignup()) throw noAccount();

  const otp = await createOtp({ identifier, channel: channel.name, ip });

  try {
    await channel.send({
      to: identifier,
      code: otp.code,
      expiresInSeconds: otp.expiresInSeconds,
      language: user?.language || language,
      userId: user?.id || null,
    });
  } catch (error) {
    console.error(`[auth] OTP send failed (${channel.name}):`, error.message.split("\n")[0]);

    if (authConfig.otp.devConsoleFallback) {
      // Development fallback: asli OTP, sirf server terminal mein. Response mein OTP nahi jaata.
      console.warn(`[auth][DEV] OTP for ${identifier}: ${otp.code} (valid ${otp.expiresInSeconds / 60} min)`);
      return {
        channel: channel.name,
        expiresInSeconds: otp.expiresInSeconds,
        resendAfterSeconds: otp.resendAfterSeconds,
      };
    }

    // Jo OTP pahuncha hi nahi, use radd karo taaki user turant dobara maang sake
    await OtpCode.destroy({ where: { identifier, channel: channel.name, consumedAt: null } });
    throw new AppError("Could not send OTP. Please try again later.", 502, { code: "OTP_SEND_FAILED" });
  }

  // Plain OTP response mein kabhi nahi
  return {
    channel: channel.name,
    expiresInSeconds: otp.expiresInSeconds,
    resendAfterSeconds: otp.resendAfterSeconds,
  };
};

// Header se aayi shop tabhi maano jab wo sach mein maujood aur active ho
const activeShopId = async (shopId) => {
  const id = Number(shopId);
  if (!Number.isInteger(id) || id < 1) return null;
  const shop = await Shop.findOne({ where: { id, status: "active" }, attributes: ["id"] });
  return shop ? shop.id : null;
};

/** Pehchaan pakki hone ke baad session: active check -> lastLoginAt -> token */
const startSession = async (user) => {
  assertActive(user);
  const ctx = await loadUserContext(user.id);
  assertShopActive(ctx); // band shop ka staff login nahi kar sakta
  user.lastLoginAt = new Date();
  await user.save();
  return { token: signAccessToken(user), user: toPublicUser(ctx) };
};

/** Step 2: OTP verify -> user (nahi hai to CUSTOMER banao) -> token */
export const verifyLoginOtp = async ({ channel: channelName = "email", identifier: raw, code, language, shopId }) => {
  const { channel, identifier } = resolveChannel(channelName, raw);

  await verifyOtp({ identifier, channel: channel.name, code });

  let user = await findUser(channel, identifier);
  if (!user) {
    if (!allowSelfSignup()) throw noAccount();
    const role = await Role.findOne({ where: { key: SELF_SIGNUP_ROLE } });
    if (!role) throw new Error(`Role ${SELF_SIGNUP_ROLE} missing. Run: npm run db:setup`);
    user = await User.create({
      [channel.userField]: identifier,
      roleId: role.id,
      shopId: await activeShopId(shopId), // customer kis shop se juda (shop admin apne customers dekh sake)
      status: "active",
      ...(language ? { language } : {}), // naya user: jis bhasha mein login kiya wahi
    });
  }
  return startSession(user);
};

// ---------- SIRF development: demo accounts bina OTP ----------
// Route tabhi lagta hai jab authConfig.devLogin.enabled ho (production mein kabhi nahi),
// aur sirf @agriquick.local wale (db:seed-demo ke) accounts khulte hain.

const isDemoEmail = (email) => typeof email === "string" && email.endsWith(authConfig.devLogin.domain);

export const listDemoAccounts = async () => {
  const users = await User.findAll({
    where: { email: { [Op.like]: `%${authConfig.devLogin.domain}` } },
    include: [{ model: Role, as: "role", attributes: ["key", "name"] }, { model: Shop, as: "shop", attributes: ["name"] }],
    order: [["id", "ASC"]],
  });
  return users.map((u) => ({
    email: u.email,
    name: u.name,
    status: u.status,
    role: { key: u.role.key, name: u.role.name },
    shop: u.shop?.name || null,
  }));
};

export const devLogin = async (rawEmail) => {
  const email = String(rawEmail || "").trim().toLowerCase();
  if (!authConfig.devLogin.enabled || !isDemoEmail(email)) {
    throw new AppError("Not found", 404, { code: "ROUTE_NOT_FOUND" });
  }
  const user = await User.findOne({ where: { email } });
  if (!user) throw noAccount();
  return startSession(user);
};

/** Sab devices se logout: purane saare tokens bekaar */
export const revokeAllSessions = (userId) =>
  User.increment("tokenVersion", { where: { id: userId } });

/** User ki pasand (theme / bhasha) */
export const updatePreferences = async (userId, preferences) => {
  await User.update(preferences, { where: { id: userId } });
  return toPublicUser(await loadUserContext(userId));
};

/** User apna naam badle */
/** Naam / mobile (mobile kisi aur ka ho to 409) */
export const updateProfile = async (userId, changes) => {
  if (changes.phone) {
    const taken = await User.findOne({ where: { phone: changes.phone, id: { [Op.ne]: userId } }, attributes: ["id"] });
    if (taken) {
      const err = new AppError("This mobile number is used by another account", 409, { code: "PHONE_TAKEN" });
      err.details = { phone: "PHONE_TAKEN" };
      throw err;
    }
  }
  const user = await User.findByPk(userId);
  await user.update(changes); // instance update: audit log mein purana / naya
  return toPublicUser(await loadUserContext(userId));
};
