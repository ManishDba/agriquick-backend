// Login OTP ki settings: kaunse channels, pehla (preferred) aur fallback channel, har channel ka provider + credentials.
// Kram: shop ki apni settings -> global (Super Admin) -> .env (AUTH_OTP_CHANNELS, NOTIFY_OTP_*_PROVIDER: purana tareeka).
// Secrets (SMTP password, Twilio token) sirf encrypted (core/secretBox) - API / log / audit mein kabhi nahi.
// OTP banana / expiry / verify / rate limit: otp.service.js (yahan kuch nahi badla).
import crypto from "node:crypto";
import { Op } from "sequelize";
import sequelize from "../../../config/db.js";
import AppError from "../../../core/AppError.js";
import { sealJson, openJson, maskSecret, secretBoxReady } from "../../../core/secretBox.js";
import { OtpSetting } from "../models/index.js";
import Shop from "../../shops/models/shop.model.js"; // seedha model (import cycle na bane)
import { getChannel, CHANNEL_NAMES } from "../channels/index.js";
import { authConfig } from "../config/auth.config.js";
import { getChannelProvider } from "../../notifications/providers/index.js";
import { describeOtpProviders, getOtpProviderDefinition, parseOtpProviderInput, buildOtpSender } from "../../notifications/providers/otp.catalog.js";

export const INHERIT = "inherit";
const GLOBAL = "global";
const shopScope = (shopId) => `shop:${shopId}`;
const cipherContext = (scope) => `otp-settings:${scope}`;
const production = () => process.env.NODE_ENV === "production";

const toShopId = (raw) => {
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
};

/** .env wali purani settings (koi DB row na ho tab) */
const envDefaults = () => {
  const enabled = authConfig.enabledChannels.filter((c) => CHANNEL_NAMES.includes(c));
  const enabledChannels = enabled.length ? enabled : ["email"];
  return { enabledChannels, preferredChannel: enabledChannels[0], fallbackChannel: null };
};

const readSecrets = (row) => (row?.secretsCipher ? openJson(row.secretsCipher, cipherContext(row.scope)) || {} : {});

/** Is row mein channel ke liye saved secret values (provider badla ho to khaali) */
const savedValues = (secrets, channel, provider) => (secrets[channel]?.provider === provider ? secrets[channel].values || {} : {});

/**
 * Channel ka provider rows ki chain mein dhoondho (pehli row jisme "inherit" nahi), warna .env.
 * -> { source: "shop:5" | "global" | "env", provider: "twilio" | null, sender | null }
 */
const resolveSender = (channel, chain) => {
  for (const row of chain) {
    if (!row) continue;
    const entry = row.providers?.[channel];
    if (entry?.provider && entry.provider !== INHERIT) {
      const values = savedValues(readSecrets(row), channel, entry.provider);
      return { source: row.scope, provider: entry.provider, sender: buildOtpSender(channel, entry.provider, { config: entry.config || {}, secrets: values }) };
    }
  }
  const sender = getChannelProvider(channel, { purpose: "otp" });
  return { source: "env", provider: sender?.name || null, sender };
};

const loadRows = async (shopId) => {
  const scopes = shopId ? [GLOBAL, shopScope(shopId)] : [GLOBAL];
  const rows = await OtpSetting.findAll({ where: { scope: scopes } });
  return { globalRow: rows.find((r) => r.scope === GLOBAL) || null, shopRow: shopId ? rows.find((r) => r.scope === shopScope(shopId)) || null : null };
};

/** Rows -> asli chalne wali settings */
const effectiveFrom = ({ globalRow, shopRow }) => {
  const ownShop = shopRow && !shopRow.inheritGlobal ? shopRow : null;
  const channelsRow = ownShop || globalRow;
  const base = channelsRow ? { enabledChannels: channelsRow.enabledChannels, preferredChannel: channelsRow.preferredChannel, fallbackChannel: channelsRow.fallbackChannel } : envDefaults();
  const chain = ownShop ? [ownShop, globalRow] : [globalRow];
  return { source: channelsRow ? channelsRow.scope : "env", ...base, resolve: (channel) => resolveSender(channel, chain) };
};

/** Login ke samay: shop ke hisaab se OTP settings (shop na ho / anjaan ho to global) */
export const getEffectiveOtpConfig = async (shopId) => effectiveFrom(await loadRows(toShopId(shopId)));

// ---------------------------------------------------------------- Super Admin

const shopNotFound = () => new AppError("Shop not found", 404, { code: "SHOP_NOT_FOUND" });

const assertShop = async (shopId) => {
  if (!shopId) return null;
  const shop = await Shop.findByPk(shopId, { attributes: ["id", "name", "status"] });
  if (!shop) throw shopNotFound();
  return shop;
};

/** Row -> screen ka roop. Secret ki value kabhi nahi: sirf { saved, hint: "••••1234" } */
const serialize = (row, shopId) => {
  const secrets = readSecrets(row);
  const base = row ? { enabledChannels: row.enabledChannels, preferredChannel: row.preferredChannel, fallbackChannel: row.fallbackChannel } : shopId ? { enabledChannels: [], preferredChannel: null, fallbackChannel: null } : envDefaults();
  return {
    scope: shopId ? shopScope(shopId) : GLOBAL,
    shopId: shopId || null,
    saved: Boolean(row),
    inheritGlobal: shopId ? (row ? row.inheritGlobal : true) : false,
    ...base,
    providers: Object.fromEntries(
      CHANNEL_NAMES.map((channel) => {
        const entry = row?.providers?.[channel];
        const provider = entry?.provider || INHERIT;
        const definition = provider === INHERIT ? null : getOtpProviderDefinition(channel, provider);
        const values = savedValues(secrets, channel, provider);
        const secretState = Object.fromEntries((definition?.fields || []).filter((f) => f.secret).map((f) => [f.key, { saved: Boolean(values[f.key]), hint: maskSecret(values[f.key]) }]));
        return [channel, { provider, config: entry?.config || {}, secrets: secretState }];
      })
    ),
    updatedAt: row?.updatedAt || null,
  };
};

const describeEffective = (rows) => {
  const eff = effectiveFrom(rows);
  return {
    source: eff.source,
    enabledChannels: eff.enabledChannels,
    preferredChannel: eff.preferredChannel,
    fallbackChannel: eff.fallbackChannel,
    providers: Object.fromEntries(
      CHANNEL_NAMES.map((channel) => {
        const r = eff.resolve(channel);
        return [channel, { source: r.source, provider: r.provider, ready: Boolean(r.sender) }];
      })
    ),
  };
};

/** Screen: global ya ek shop ki settings + asli chalne wali + providers ki list + kin shops ki apni settings */
export const getOtpSettings = async (rawShopId) => {
  const shopId = toShopId(rawShopId);
  const shop = await assertShop(shopId);
  const rows = await loadRows(shopId);
  const overrides = await OtpSetting.findAll({
    where: { scope: { [Op.like]: "shop:%" } },
    include: [{ model: Shop, as: "shop", attributes: ["id", "name"] }],
    order: [["updatedAt", "DESC"]],
  });
  return {
    shop: shop ? { id: shop.id, name: shop.name, status: shop.status } : null,
    settings: serialize(shopId ? rows.shopRow : rows.globalRow, shopId),
    global: shopId ? serialize(rows.globalRow, null) : null,
    effective: describeEffective(rows),
    catalog: describeOtpProviders(),
    channels: CHANNEL_NAMES,
    encryptionReady: secretBoxReady(),
    overrides: overrides.map((o) => ({ shopId: o.shopId, name: o.shop?.name || null, inheritGlobal: o.inheritGlobal, updatedAt: o.updatedAt })),
  };
};

const fieldError = (errors) => {
  const err = new AppError("Please correct the highlighted fields", 400, { code: "VALIDATION_ERROR" });
  err.details = errors;
  return err;
};

/**
 * Provider ka hissa jaancho. -> { entry: { provider, config }, secretEntry: { provider, values } | null }
 * errors mein "providers.sms.config.accountSid" jaise naam.
 */
const parseProvider = (channel, input, savedSecrets, errors) => {
  const name = typeof input?.provider === "string" ? input.provider.trim() : INHERIT;
  const prefix = `providers.${channel}`;
  if (name === INHERIT) return { entry: { provider: INHERIT }, secretEntry: null };
  const definition = getOtpProviderDefinition(channel, name);
  if (!definition) {
    errors[`${prefix}.provider`] = "PROVIDER_INVALID";
    return null;
  }
  if (definition.devOnly && production()) {
    errors[`${prefix}.provider`] = "PROVIDER_DEV_ONLY";
    return null;
  }
  const parsed = parseOtpProviderInput(definition, input, savedValues(savedSecrets, channel, name));
  for (const [k, v] of Object.entries(parsed.errors)) errors[`${prefix}.${k}`] = v;
  const hasSecrets = Object.keys(parsed.secrets).length > 0;
  return { entry: { provider: name, config: parsed.config }, secretEntry: hasSecrets ? { provider: name, values: parsed.secrets } : null };
};

/** Global / shop ki settings save (sirf SUPER_ADMIN; route par jaanch). Audit: model hook (secretsCipher "[REDACTED]") */
export const saveOtpSettings = async (actor, input) => {
  const shopId = toShopId(input.shopId);
  await assertShop(shopId);
  const scope = shopId ? shopScope(shopId) : GLOBAL;

  return sequelize.transaction(async (transaction) => {
    const row = await OtpSetting.findOne({ where: { scope }, lock: transaction.LOCK.UPDATE, transaction });
    const globalRow = shopId ? await OtpSetting.findOne({ where: { scope: GLOBAL }, transaction }) : null;
    const errors = {};
    const savedSecrets = readSecrets(row);
    const providers = { ...(row?.providers || {}) };
    const secrets = { ...savedSecrets };

    for (const channel of CHANNEL_NAMES) {
      if (!input.providers || !(channel in input.providers)) continue;
      const parsed = parseProvider(channel, input.providers[channel], savedSecrets, errors);
      if (!parsed) continue;
      providers[channel] = parsed.entry;
      if (parsed.secretEntry) secrets[channel] = parsed.secretEntry;
      else delete secrets[channel];
    }

    const inheritGlobal = shopId ? input.inheritGlobal === true : false;
    // Global par chalti shop: apni purani channel settings rakho (baad mein wapas apni karne par kaam aaye)
    const keep = row || globalRow;
    const channels = inheritGlobal
      ? { enabledChannels: keep?.enabledChannels || envDefaults().enabledChannels, preferredChannel: keep?.preferredChannel || envDefaults().preferredChannel, fallbackChannel: keep?.fallbackChannel ?? null }
      : { enabledChannels: input.enabledChannels, preferredChannel: input.preferredChannel, fallbackChannel: input.fallbackChannel };
    const draft = { scope, inheritGlobal, ...channels, providers };

    // Har chalu channel ka koi provider hona chahiye (shop -> global -> .env)
    if (!inheritGlobal && !Object.keys(errors).length) {
      const hasSecrets = Object.keys(secrets).length > 0;
      const preview = { ...draft, secretsCipher: hasSecrets && secretBoxReady() ? sealJson(secrets, cipherContext(scope)) : null };
      for (const channel of input.enabledChannels) {
        const fromDraft = hasSecrets && !secretBoxReady() ? null : resolveSender(channel, [preview, shopId ? globalRow : null]);
        if (fromDraft && !fromDraft.sender) errors[`providers.${channel}.provider`] = "PROVIDER_REQUIRED";
      }
    }
    if (Object.keys(errors).length) throw fieldError(errors);

    const hasSecrets = Object.keys(secrets).length > 0;
    if (hasSecrets && !secretBoxReady()) {
      throw new AppError("Encryption key is not configured on the server", 409, { code: "CONFIG_KEY_MISSING" });
    }
    const values = { ...draft, shopId, secretsCipher: hasSecrets ? sealJson(secrets, cipherContext(scope)) : null, updatedBy: actor.id };
    if (row) await row.update(values, { transaction });
    else await OtpSetting.create(values, { transaction });
    return null;
  }).then(() => getOtpSettings(shopId));
};

/** Shop ki apni settings hatao -> global par wapas */
export const resetShopOtpSettings = async (rawShopId) => {
  const shopId = toShopId(rawShopId);
  await assertShop(shopId);
  const row = await OtpSetting.findOne({ where: { scope: shopScope(shopId) } });
  if (row) await row.destroy(); // instance destroy: audit log mein
  return getOtpSettings(shopId);
};

/** Error ka saaf roop: ek line, chhota, aur kisi secret ki value kabhi nahi */
const safeError = (err, secretValues = []) => {
  let text = String(err?.message || "Failed").split("\n")[0].slice(0, 200);
  for (const s of secretValues) if (s && s.length >= 4) text = text.split(s).join("••••");
  return text;
};

/**
 * Test ke liye sender: screen ka draft (abhi save nahi) ya saved/asli.
 *   input = { shopId?, channel, provider?, config?, secrets? } - provider na ho = abhi chal rahi settings
 */
const senderForTest = async (input) => {
  const shopId = toShopId(input.shopId);
  await assertShop(shopId);
  const channel = input.channel;
  const rows = await loadRows(shopId);

  if (!input.provider) {
    const r = effectiveFrom(rows).resolve(channel);
    return { ...r, secretValues: [] };
  }
  const row = shopId ? rows.shopRow : rows.globalRow;
  if (input.provider === INHERIT) {
    const chain = shopId ? [rows.globalRow] : [];
    return { ...resolveSender(channel, chain), secretValues: [] };
  }
  const errors = {};
  const parsed = parseProvider(channel, input, readSecrets(row), errors);
  if (Object.keys(errors).length) throw fieldError(errors);
  const secretValues = Object.values(parsed.secretEntry?.values || {});
  const sender = buildOtpSender(channel, parsed.entry.provider, { config: parsed.entry.config, secrets: parsed.secretEntry?.values || {} });
  return { source: "draft", provider: parsed.entry.provider, sender, secretValues };
};

const notConfigured = () => new AppError("This channel has no working provider", 409, { code: "PROVIDER_NOT_CONFIGURED" });

/** Provider se judaav sahi? (sandesh bheje bina) -> { ok, provider, source, error? } */
export const testOtpConnection = async (input) => {
  const { sender, provider, source, secretValues } = await senderForTest(input);
  if (!sender) throw notConfigured();
  try {
    if (typeof sender.test === "function") await sender.test();
    return { ok: true, provider, source };
  } catch (err) {
    return { ok: false, provider, source, error: safeError(err, secretValues) };
  }
};

const maskTo = (to) => {
  const s = String(to);
  const [name, domain] = s.split("@");
  return domain ? `${name.slice(0, 2)}***@${domain}` : `****${s.slice(-4)}`;
};

/**
 * Test OTP: asli template + chuna provider se ek namuna OTP. Code random hai, kahin save nahi,
 * login mein kaam nahi aata, aur jawab mein kabhi nahi aata.
 */
export const sendTestOtp = async (actor, input) => {
  const channel = getChannel(input.channel);
  const to = channel.normalize(input.to);
  if (!channel.isValidIdentifier(to)) {
    const err = new AppError("Please enter a valid recipient", 400, { code: channel.name === "email" ? "EMAIL_INVALID" : "PHONE_INVALID" });
    err.details = { to: channel.name === "email" ? "EMAIL_INVALID" : "PHONE_INVALID" };
    throw err;
  }
  const { sender, provider, source, secretValues } = await senderForTest(input);
  if (!sender) throw notConfigured();
  const code = crypto.randomInt(0, 10 ** authConfig.otp.length).toString().padStart(authConfig.otp.length, "0");
  try {
    await channel.send({ to, code, expiresInSeconds: authConfig.otp.expiryMinutes * 60, language: actor.language || "en", userId: actor.id, shopId: toShopId(input.shopId), provider: sender });
  } catch (err) {
    throw new AppError("Test OTP could not be sent", 502, { code: "OTP_TEST_FAILED", params: { error: safeError(err, secretValues) } });
  }
  return { sent: true, provider, source, to: maskTo(to) };
};

