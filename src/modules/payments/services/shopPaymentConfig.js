// Shop ke bhugtan ke tareeke + online gateway (runtime). Halka module: sirf model + gateway + encryption -
// orders module bhi seedha use karta hai (import ka chakkar nahi).
import AppError from "../../../core/AppError.js";
import { openJson } from "../../../core/secretBox.js";
import { ShopPaymentSetting, PaymentAccount } from "../models/index.js";
import { getGateway } from "./gateways/index.js";
import envRazorpay, { makeRazorpay } from "./gateways/razorpay.gateway.js";
import { isFeatureEnabled } from "../../../config/features.js";
import { MANUAL_METHODS } from "../config/payment.options.js";

export const GATEWAY_PROVIDERS = ["inherit", "razorpay", "off"];
export const DEFAULT_SETTINGS = Object.freeze({ checkoutCod: true, checkoutOnline: true, counterMethods: [...MANUAL_METHODS], upiId: null, upiName: null, gatewayProvider: "inherit", gatewayKeyId: null });

/** Darj hone wale tareeke: khata module is shop ko na diya ho to udhaar nahi */
const counterMethodsOf = (shopId, settings) => settings.counterMethods.filter((m) => m !== "UDHAAR" || isFeatureEnabled("khata", shopId));

export const cipherContext = (shopId) => `shop-payment:${shopId}`;
export const readSecrets = (row) => (row?.secretsCipher ? openJson(row.secretsCipher, cipherContext(row.shopId)) || {} : {});

/** Shop ki settings (row ya default) */
export const loadShopPayment = async (shopId, transaction) => {
  const row = shopId ? await ShopPaymentSetting.findByPk(shopId, { transaction }) : null;
  return { row, settings: row ? row.get({ plain: true }) : { ...DEFAULT_SETTINGS, shopId } };
};

/** Settings -> gateway ya null. razorpay: shop ka apna (secret decrypt); inherit: .env; off: nahi */
export const gatewayFromSettings = (settings, row) => {
  if (settings.gatewayProvider === "off") return null;
  if (settings.gatewayProvider === "razorpay") {
    const secrets = readSecrets(row);
    const gateway = makeRazorpay(() => ({ keyId: settings.gatewayKeyId, keySecret: secrets.keySecret, webhookSecret: secrets.webhookSecret }));
    return gateway.isConfigured() ? gateway : null;
  }
  return getGateway();
};

export const gatewayForShop = async (shopId, transaction) => {
  const { row, settings } = await loadShopPayment(shopId, transaction);
  return gatewayFromSettings(settings, row);
};

/** Grahak checkout ke liye (public): kaunse tareeke + UPI (secret kabhi nahi) */
export const checkoutOptionsForShop = async (shopId) => {
  const { row, settings } = await loadShopPayment(shopId);
  const gateway = settings.checkoutOnline ? gatewayFromSettings(settings, row) : null;
  // Grahak ko UPI: default chalu UPI khata (Payment accounts), warna purani setting wala UPI
  const upiAccount = shopId ? await PaymentAccount.findOne({ where: { shopId, type: "UPI", status: "active", isDefault: true }, attributes: ["upiId", "holderName", "label"] }) : null;
  return {
    cod: settings.checkoutCod,
    online: { enabled: Boolean(gateway), gateway: gateway?.name || null },
    upi: upiAccount ? { id: upiAccount.upiId, name: upiAccount.holderName || upiAccount.label } : settings.upiId ? { id: settings.upiId, name: settings.upiName || null } : null,
    counterMethods: counterMethodsOf(shopId, settings), // dukaan par darj hone wale (shop admin ka form)
  };
};

const disabled = (code, field) => {
  const err = new AppError("This payment method is not available at this shop", 409, { code });
  if (field) err.details = { [field]: code };
  return err;
};

/** Order dete waqt: cod / online shop ne chalu rakha hai? */
export const assertCheckoutMethod = async (shopId, method, transaction) => {
  const { row, settings } = await loadShopPayment(shopId, transaction);
  if (method === "cod" && !settings.checkoutCod) throw disabled("PAYMENT_METHOD_DISABLED", "paymentMethod");
  if (method === "online" && (!settings.checkoutOnline || !gatewayFromSettings(settings, row))) throw disabled("ONLINE_PAYMENT_DISABLED", "paymentMethod");
};

/** Dukaan par darj karte waqt: tareeka is shop mein chalu hai? */
export const assertCounterMethod = async (shopId, method, transaction) => {
  const { settings } = await loadShopPayment(shopId, transaction);
  if (!counterMethodsOf(shopId, settings).includes(method)) throw disabled("PAYMENT_METHOD_DISABLED", "method");
};

/**
 * Webhook: kaunse gateways (.env + shops ke apne Razorpay) - signature se pehchaan.
 * [{ gateway, shopId }] - shopId: shop ke apne secret se aaya event sirf USI shop ke payments badal sakta hai
 * (ek shop ka secret doosri shop ka order "paid" na kar sake). null = platform (.env) - sab shops.
 */
export const webhookGateways = async (name) => {
  const list = [];
  const envGateway = getGateway();
  if (envGateway?.name === name) list.push({ gateway: envGateway, shopId: null });
  if (name === "razorpay") {
    // .env ka RAZORPAY_WEBHOOK_SECRET: PAYMENT_GATEWAY razorpay na ho tab bhi (shops "inherit" se chalu kar sakti hain)
    if (envGateway?.name !== "razorpay" && envRazorpay.isConfigured() && process.env.RAZORPAY_WEBHOOK_SECRET) list.push({ gateway: envRazorpay, shopId: null });
    const rows = await ShopPaymentSetting.findAll({ where: { gatewayProvider: "razorpay" } });
    for (const row of rows) {
      const g = gatewayFromSettings(row.get({ plain: true }), row);
      if (g) list.push({ gateway: g, shopId: row.shopId });
    }
  }
  return list;
};
