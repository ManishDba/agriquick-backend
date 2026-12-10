import * as purchases from "../services/purchase.service.js";

const send = (res, purchase, status = 200) => res.status(status).json({ success: true, purchase });

export const list = async (req, res) => {
  res.json({ success: true, ...(await purchases.listPurchases(req.user, req.validated)) });
};
export const lookupVariants = async (req, res) => {
  res.json({ success: true, variants: await purchases.lookupVariants(req.user, req.validated) });
};
export const get = async (req, res) => send(res, await purchases.getPurchase(req.user, req.params.id));
export const create = async (req, res) => send(res, await purchases.createPurchase(req.user, req.validated), 201);
export const update = async (req, res) => send(res, await purchases.updatePurchase(req.user, req.params.id, req.validated));
export const order = async (req, res) => send(res, await purchases.markOrdered(req.user, req.params.id));
export const receive = async (req, res) => send(res, await purchases.receivePurchase(req.user, req.params.id, req.validated));
export const cancel = async (req, res) => send(res, await purchases.cancelPurchase(req.user, req.params.id, req.validated));
export const pay = async (req, res) => send(res, await purchases.recordPayment(req.user, req.params.id, req.validated));
