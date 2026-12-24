import * as payments from "../services/payment.service.js";
import { receiptFor } from "../services/receiptPdf.service.js";

const send = (res, payment, status = 200) => res.status(status).json({ success: true, payment });

// Checkout: ?shopId= (grahak ki chuni shop) warna user / site ki shop
export const config = async (req, res) => res.json({ success: true, config: await payments.getPaymentConfig(req.query.shopId || req.user?.shopId || req.shopId) });
export const list = async (req, res) => res.json({ success: true, ...(await payments.listPayments(req.user, req.validated)) });
export const forOrder = async (req, res) => res.json({ success: true, ...(await payments.getOrderPayments(req.user, req.params.orderId)) });
export const get = async (req, res) => send(res, await payments.getPayment(req.user, req.params.id));

// Wahi requestId dobara: 200 + pehla record (duplicate: true); naya: 201
export const record = async (req, res) => {
  const { payment, duplicate } = await payments.recordPayment(req.user, req.validated);
  res.status(duplicate ? 200 : 201).json({ success: true, payment, duplicate });
};
export const refund = async (req, res) => {
  const { payment, duplicate } = await payments.refundPayment(req.user, req.params.id, req.validated);
  res.status(duplicate ? 200 : 201).json({ success: true, payment, duplicate });
};

export const onlineStart = async (req, res) => res.json({ success: true, ...(await payments.startOnlinePayment(req.user, req.validated)) });
export const onlineVerify = async (req, res) => send(res, await payments.verifyOnlinePayment(req.user, req.validated));
export const onlineFail = async (req, res) => send(res, await payments.reportOnlineFailure(req.user, req.params.id, req.validated));
export const mockComplete = async (req, res) => send(res, await payments.mockComplete(req.user, req.validated));

/** Gateway webhook: login nahi; signature rawBody par */
export const webhook = async (req, res) => res.json({ success: true, ...(await payments.handleWebhook(req.params.gateway, req.rawBody, req.headers, req.body)) });
/** Razorpay webhook (seedha raasta): POST /api/payments/razorpay/webhook */
export const razorpayWebhook = async (req, res) => res.json({ success: true, ...(await payments.handleWebhook("razorpay", req.rawBody, req.headers, req.body)) });
/** Shop / admin: payment ka webhook itihaas */
export const webhookEvents = async (req, res) => res.json({ success: true, events: await payments.webhookHistory(req.user, Number(req.params.id)) });

export const receipt = async (req, res) => {
  const { buffer, filename } = await receiptFor(req.user, req.params.id);
  res.set({
    "Content-Type": "application/pdf",
    "Content-Length": String(buffer.length),
    "Content-Disposition": `${req.query.download === "1" ? "attachment" : "inline"}; filename="${filename}"`,
    "Cache-Control": "private, no-store",
  });
  res.send(buffer);
};

// ---------- Super Admin: shop ke bhugtan ke tareeke ----------
import * as shopPayments from "../services/shopPaymentSettings.service.js";
import * as accountsService from "../services/paymentAccounts.service.js";
const ownShop = (req) => accountsService.assertShopPaymentAccess(req.user, req.params.shopId, "payment.manage"); // shop admin: sirf apni
export const shopSettings = async (req, res) => {
  ownShop(req);
  res.json({ success: true, ...(await shopPayments.getShopPaymentSettings(req.params.shopId)) });
};
export const saveShopSettings = async (req, res) => {
  ownShop(req);
  res.json({ success: true, ...(await shopPayments.saveShopPaymentSettings(req.user, req.params.shopId, req.validated)) });
};
export const setShopCod = async (req, res) => {
  ownShop(req);
  res.json({ success: true, ...(await shopPayments.setCashOnDelivery(req.user, req.params.shopId, req.validated.enabled)) });
};
export const testShopGateway = async (req, res) => {
  ownShop(req);
  res.json({ success: true, result: await shopPayments.testShopGateway(req.params.shopId, req.validated) });
};

// ---------- paisa lene ke khate ----------
export const accounts = async (req, res) => res.json({ success: true, ...(await accountsService.listAccounts(req.user, req.validated)) });
export const createAccount = async (req, res) => res.status(201).json({ success: true, account: await accountsService.createAccount(req.user, Number(req.params.shopId), req.validated) });
export const updateAccount = async (req, res) => res.json({ success: true, account: await accountsService.updateAccount(req.user, req.params.id, req.validated) });
export const removeAccount = async (req, res) => res.json({ success: true, ...(await accountsService.removeAccount(req.user, req.params.id)) });
