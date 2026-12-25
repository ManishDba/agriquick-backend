// Super Admin: kisi shop ke bhugtan ke tareeke + online gateway (shop ka apna Razorpay). Secret encrypted (core/secretBox),
// jawab mein kabhi nahi - sirf "saved ••••1234". Badlaav audit log mein (model hook; secretsCipher "[REDACTED]").
import sequelize from "../../../config/db.js";
import AppError from "../../../core/AppError.js";
import { sealJson, maskSecret, secretBoxReady } from "../../../core/secretBox.js";
import { Shop } from "../../shops/index.js";
import { ShopPaymentSetting } from "../models/index.js";
import { makeRazorpay } from "./gateways/razorpay.gateway.js";
import { getGateway } from "./gateways/index.js";
import { loadShopPayment, readSecrets, cipherContext, gatewayFromSettings, checkoutOptionsForShop } from "./shopPaymentConfig.js";

const SECRET_FIELDS = ["keySecret", "webhookSecret"];

const shopOrFail = async (shopId) => {
  const shop = await Shop.findByPk(shopId, { attributes: ["id", "name"] });
  if (!shop) throw new AppError("Shop not found", 404, { code: "SHOP_NOT_FOUND" });
  return shop;
};

const webhookUrl = () => (process.env.PUBLIC_URL ? `${process.env.PUBLIC_URL.replace(/\/$/, "")}/api/payments/razorpay/webhook` : null);

const serialize = (shop, row, settings) => {
  const secrets = readSecrets(row);
  return {
    shop: { id: shop.id, name: shop.name },
    saved: Boolean(row),
    checkoutCod: settings.checkoutCod,
    codAdvancePercent: settings.codAdvancePercent,
    checkoutOnline: settings.checkoutOnline,
    counterMethods: settings.counterMethods,
    upiId: settings.upiId || null,
    upiName: settings.upiName || null,
    gateway: {
      provider: settings.gatewayProvider,
      keyId: settings.gatewayKeyId || null,
      secrets: Object.fromEntries(SECRET_FIELDS.map((k) => [k, { saved: Boolean(secrets[k]), hint: maskSecret(secrets[k]) }])),
      envGateway: getGateway()?.name || null, // "inherit" chune to ye chalega
    },
    webhookUrl: webhookUrl(),
    encryptionReady: secretBoxReady(),
    updatedAt: row?.updatedAt || null,
  };
};

export const getShopPaymentSettings = async (shopId) => {
  const shop = await shopOrFail(shopId);
  const { row, settings } = await loadShopPayment(shop.id);
  return { settings: serialize(shop, row, settings), effective: await checkoutOptionsForShop(shop.id) };
};

const fieldError = (errors) => {
  const err = new AppError("Please correct the highlighted fields", 400, { code: "VALIDATION_ERROR" });
  err.details = errors;
  return err;
};

/** Gateway ka hissa: secret khaali = pehle wala (provider wahi ho to) */
const readGateway = (input, saved, errors) => {
  const provider = input.provider;
  if (provider !== "razorpay") return { provider, keyId: null, secrets: {} };
  const keyId = input.keyId;
  if (!keyId) errors["gateway.keyId"] = "FIELD_REQUIRED";
  else if (!/^rzp_(test|live)_[A-Za-z0-9]{6,40}$/.test(keyId)) errors["gateway.keyId"] = "FIELD_INVALID";
  const keep = saved.provider === "razorpay" ? saved.secrets : {};
  const secrets = {};
  for (const k of SECRET_FIELDS) {
    const given = input[k];
    if (given) {
      if (given.length < 8 || given.length > 128) errors[`gateway.${k}`] = "FIELD_INVALID";
      else secrets[k] = given;
    } else if (keep[k]) secrets[k] = keep[k];
  }
  if (!secrets.keySecret) errors["gateway.keySecret"] = "FIELD_REQUIRED";
  return { provider, keyId, secrets };
};

export const saveShopPaymentSettings = async (actor, shopId, input) => {
  const shop = await shopOrFail(shopId);
  await sequelize.transaction(async (transaction) => {
    const row = await ShopPaymentSetting.findByPk(shop.id, { lock: transaction.LOCK.UPDATE, transaction });
    const errors = {};
    const gateway = readGateway(input.gateway, { provider: row?.gatewayProvider, secrets: readSecrets(row) }, errors);
    if (Object.keys(errors).length) throw fieldError(errors);
    const hasSecrets = Object.keys(gateway.secrets).length > 0;
    if (hasSecrets && !secretBoxReady()) throw new AppError("Encryption key is not configured on the server", 409, { code: "CONFIG_KEY_MISSING" });
    const values = {
      shopId: shop.id,
      checkoutCod: input.checkoutCod,
      checkoutOnline: input.checkoutOnline,
      counterMethods: input.counterMethods,
      upiId: input.upiId,
      upiName: input.upiName,
      gatewayProvider: gateway.provider,
      gatewayKeyId: gateway.keyId,
      secretsCipher: hasSecrets ? sealJson(gateway.secrets, cipherContext(shop.id)) : null,
      updatedBy: actor.id,
    };
    if (row) await row.update(values, { transaction });
    else await ShopPaymentSetting.create(values, { transaction });
  });
  return getShopPaymentSettings(shop.id);
};

/** COD chalu / band + kam se kam advance % (gateway / secret ko chhuye bina). Dono tareeke band nahi ho sakte: grahak order hi na de paye */
export const setCashOnDelivery = async (actor, shopId, { enabled, advancePercent }) => {
  const shop = await shopOrFail(shopId);
  await sequelize.transaction(async (transaction) => {
    const row = await ShopPaymentSetting.findByPk(shop.id, { lock: transaction.LOCK.UPDATE, transaction });
    const { settings } = await loadShopPayment(shop.id, transaction);
    const onlineReady = settings.checkoutOnline && gatewayFromSettings(settings, row);
    const values = { checkoutCod: enabled, codAdvancePercent: advancePercent ?? settings.codAdvancePercent, updatedBy: actor.id };
    if (enabled && values.codAdvancePercent > 0 && !onlineReady) {
      throw new AppError("Turn on online payment to take an advance", 409, { code: "COD_ADVANCE_NEEDS_ONLINE" });
    }
    if (!enabled && !onlineReady) {
      throw new AppError("Turn on online payment before turning off cash on delivery", 409, { code: "COD_ONLY_METHOD" });
    }
    if (row) await row.update(values, { transaction });
    else await ShopPaymentSetting.create({ shopId: shop.id, ...values }, { transaction });
  });
  return getShopPaymentSettings(shop.id);
};

/** Gateway se judaav (paisa nahi chalta). Draft (form) ya saved. -> { ok, gateway, error? } */
export const testShopGateway = async (shopId, input) => {
  const shop = await shopOrFail(shopId);
  const { row, settings } = await loadShopPayment(shop.id);
  let gateway;
  let secretValues = [];
  if (input.provider === "razorpay") {
    const errors = {};
    const draft = readGateway(input, { provider: settings.gatewayProvider, secrets: readSecrets(row) }, errors);
    if (Object.keys(errors).length) throw fieldError(errors);
    secretValues = Object.values(draft.secrets);
    gateway = makeRazorpay(() => ({ keyId: draft.keyId, keySecret: draft.secrets.keySecret, webhookSecret: draft.secrets.webhookSecret }));
  } else if (input.provider === "off") {
    return { ok: false, gateway: null, error: "Online payment is turned off" };
  } else {
    gateway = input.provider ? getGateway() : gatewayFromSettings(settings, row);
  }
  if (!gateway) return { ok: false, gateway: null, error: "No online gateway is configured" };
  try {
    if (typeof gateway.test === "function") await gateway.test();
    return { ok: true, gateway: gateway.name };
  } catch (err) {
    let text = String(err?.message || "Failed").split("\n")[0].slice(0, 200);
    for (const s of secretValues) if (s) text = text.split(s).join("••••");
    return { ok: false, gateway: gateway.name, error: text };
  }
};
