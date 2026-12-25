import { Op } from "sequelize";
import { User, Role, OtpCode } from "../models/index.js";
import Shop from "../../shops/models/shop.model.js"; // seedha model (shops/index.js se import cycle na bane)
import { getChannel } from "../channels/index.js";
import { getEffectiveOtpConfig } from "./otpConfig.service.js";
import { createOtp, verifyOtp } from "./otp.service.js";
import { signAccessToken } from "./token.service.js";
import { loadUserContext, toPublicUser } from "./userContext.service.js";
import { SELF_SIGNUP_ROLE } from "../config/rbac.defaults.js";
import { authConfig } from "../config/auth.config.js";
import { assertShopActive } from "./access.service.js";
import { verifyGoogleToken } from "./googleToken.service.js";
import { isDemoIdentifier, demoOtpRequestResponse, verifyDemoOtp } from "./demoLogin.service.js";
import AppError from "../../../core/AppError.js";

const allowSelfSignup = () => (process.env.AUTH_ALLOW_SIGNUP || "true").toLowerCase() === "true";

const channelUnavailable = () => new AppError("This login method is not available", 400, { code: "CHANNEL_UNAVAILABLE" });

const resolveChannel = (channelName, rawIdentifier) => {
  const channel = getChannel(channelName);
  if (!channel) throw channelUnavailable();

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

/**
 * OTP settings kis shop ki: maujooda user ki apni shop (platform user = global), naya user = jis shop se login.
 * Channel chalu na ho to CHANNEL_UNAVAILABLE.
 */
const otpConfigFor = async (channel, user, requestShopId) => {
  const config = await getEffectiveOtpConfig(user ? user.shopId : requestShopId);
  if (!config.enabledChannels.includes(channel.name)) throw channelUnavailable();
  return config;
};

const maskDestination = (to) => {
  const [name, domain] = String(to).split("@");
  return domain ? `${name.slice(0, 2)}***@${domain}` : `****${String(to).slice(-4)}`;
};

/**
 * Pehla channel fail: fallback channel (settings) se wahi OTP bhejo. Pata: same tarah ka ho (SMS <-> WhatsApp)
 * to wahi number, warna maujooda user ke profile se (email <-> mobile). -> { name, to } ya null
 */
const sendFallback = async (config, channel, identifier, user, message) => {
  const name = config.fallbackChannel;
  if (!name || name === channel.name || !config.enabledChannels.includes(name)) return null;
  const fallback = getChannel(name);
  if (!fallback) return null;
  const to = fallback.userField === channel.userField ? identifier : user?.[fallback.userField];
  if (!to) return null;
  try {
    await fallback.send({ ...message, to, provider: config.resolve(name).sender });
    return { name, to };
  } catch (error) {
    console.error(`[auth] OTP fallback failed (${name}):`, error.message.split("\n")[0]);
    return null;
  }
};

/** Step 1: OTP bhejna. language = email kis bhasha mein jaye (user ki pasand pehle). shopId = jis shop se login */
export const requestLoginOtp = async ({ channel: channelName = "email", identifier: raw, ip, language, shopId }) => {
  const { channel, identifier } = resolveChannel(channelName, raw);

  // Razorpay demo customer (DEMO_LOGIN_ENABLED): kuch nahi bhejna, tay OTP verify par jaancha jaata hai
  if (isDemoIdentifier(channel.name, identifier)) return demoOtpRequestResponse();

  const user = await findUser(channel, identifier);
  assertActive(user);
  if (!user && !allowSelfSignup()) throw noAccount();
  const config = await otpConfigFor(channel, user, shopId);

  const otp = await createOtp({ identifier, channel: channel.name, ip });
  const message = {
    code: otp.code,
    expiresInSeconds: otp.expiresInSeconds,
    language: user?.language || language,
    userId: user?.id || null,
    shopId: user ? user.shopId : null,
  };

  try {
    await channel.send({ ...message, to: identifier, provider: config.resolve(channel.name).sender });
  } catch (error) {
    console.error(`[auth] OTP send failed (${channel.name}):`, error.message.split("\n")[0]);

    const fallback = await sendFallback(config, channel, identifier, user, message);
    if (fallback) {
      return {
        channel: channel.name,
        deliveredVia: fallback.name,
        destination: maskDestination(fallback.to),
        expiresInSeconds: otp.expiresInSeconds,
        resendAfterSeconds: otp.resendAfterSeconds,
      };
    }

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
    deliveredVia: channel.name,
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

/** Naya CUSTOMER (OTP ya Google se pehchaan pakki hone ke BAAD hi bulao) */
const createCustomer = async ({ shopId, language, ...fields }) => {
  if (!allowSelfSignup()) throw noAccount();
  const role = await Role.findOne({ where: { key: SELF_SIGNUP_ROLE } });
  if (!role) throw new Error(`Role ${SELF_SIGNUP_ROLE} missing. Run: npm run db:setup`);
  return User.create({
    ...fields,
    roleId: role.id,
    shopId: await activeShopId(shopId), // customer kis shop se juda (shop admin apne customers dekh sake)
    status: "active",
    ...(language ? { language } : {}), // naya user: jis bhasha mein login kiya wahi
  });
};

/** Step 2: OTP verify -> user (nahi hai to CUSTOMER banao) -> token */
export const verifyLoginOtp = async ({ channel: channelName = "email", identifier: raw, code, language, shopId }) => {
  const { channel, identifier } = resolveChannel(channelName, raw);
  // Razorpay demo customer: tay OTP + sirf CUSTOMER role; session normal jaisa (active / shop jaanch)
  if (isDemoIdentifier(channel.name, identifier)) return startSession(await verifyDemoOtp(code));

  const existing = await findUser(channel, identifier);
  await otpConfigFor(channel, existing, shopId);

  await verifyOtp({ identifier, channel: channel.name, code });

  const user = existing || (await createCustomer({ [channel.userField]: identifier, shopId, language }));
  return startSession(user);
};

/** "Sign in with Google": Google ka token jaancho -> usi email ka CUSTOMER (nahi hai to banao) -> session */
export const googleLogin = async ({ credential, language, shopId }) => {
  if (!authConfig.google.enabled) throw channelUnavailable();
  const { email, name } = await verifyGoogleToken(credential);

  const findByEmail = () => User.findOne({ where: { email } });
  let user = await findByEmail();
  if (!user) {
    try {
      user = await createCustomer({ email, name, shopId, language });
    } catch (error) {
      // Do baar tap: doosri request ne abhi yahi account bana diya
      if (error.name !== "SequelizeUniqueConstraintError") throw error;
      user = await findByEmail();
      if (!user) throw error;
    }
  }

  // Admin / staff / delivery: sirf OTP (Google account chori ho to bhi admin tak raasta nahi)
  const role = await Role.findByPk(user.roleId, { attributes: ["key"] });
  if (role?.key !== SELF_SIGNUP_ROLE) {
    throw new AppError("Please sign in with OTP for this account", 403, { code: "GOOGLE_CUSTOMER_ONLY" });
  }
  return startSession(user);
};

// ---------- SIRF development: Quick login (bina OTP) ----------
// Route tabhi lagta hai jab authConfig.devLogin.enabled ho (DEV_LOGIN=true + production nahi).
//   demo accounts (@agriquick.local): kahin se bhi (dev server par)
//   baaki saare (asli) accounts: sirf isi computer se (localhost) - LAN / bahar se nahi
// Band / blocked account nahi khulta (startSession jaanchta hai).

const isDemoEmail = (email) => typeof email === "string" && email.endsWith(authConfig.devLogin.domain);
const isLoopback = (ip) => ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(String(ip || ""));
const ROLE_ORDER = ["SUPER_ADMIN", "SHOP_ADMIN", "DELIVERY_PARTNER", "CUSTOMER"];

/** Quick login ki list: localhost se saare users, warna sirf demo */
export const listDemoAccounts = async ({ ip } = {}) => {
  const users = await User.findAll({
    where: isLoopback(ip) ? {} : { email: { [Op.like]: `%${authConfig.devLogin.domain}` } },
    include: [{ model: Role, as: "role", attributes: ["key", "name"] }, { model: Shop, as: "shop", attributes: ["name"] }],
    order: [["id", "ASC"]],
    limit: 200,
  });
  const rank = (u) => (ROLE_ORDER.indexOf(u.role.key) + 1 || 99);
  return users
    .sort((x, y) => rank(x) - rank(y) || String(x.name || x.email || "").localeCompare(String(y.name || y.email || "")))
    .map((u) => ({
      id: u.id,
      email: u.email,
      phone: u.phone,
      name: u.name,
      status: u.status,
      demo: isDemoEmail(u.email),
      role: { key: u.role.key, name: u.role.name },
      shop: u.shop?.name || null,
    }));
};

/** { userId } ya { email } -> session. Asli account sirf localhost se */
export const devLogin = async ({ email: rawEmail, userId } = {}, { ip } = {}) => {
  const notFound = () => new AppError("Not found", 404, { code: "ROUTE_NOT_FOUND" });
  if (!authConfig.devLogin.enabled) throw notFound();
  const email = String(rawEmail || "").trim().toLowerCase();
  const id = Number(userId);
  const user = Number.isInteger(id) && id > 0 ? await User.findByPk(id) : email ? await User.findOne({ where: { email } }) : null;
  if (!user) throw notFound();
  if (!isDemoEmail(user.email) && !isLoopback(ip)) throw notFound(); // asli account: sirf localhost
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
