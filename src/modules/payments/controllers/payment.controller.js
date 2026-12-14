import * as payments from "../services/payment.service.js";
import { receiptFor } from "../services/receiptPdf.service.js";

const send = (res, payment, status = 200) => res.status(status).json({ success: true, payment });

export const config = async (req, res) => res.json({ success: true, config: payments.getPaymentConfig() });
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
