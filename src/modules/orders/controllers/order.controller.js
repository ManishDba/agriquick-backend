import * as orders from "../services/order.service.js";

const send = (res, order, status = 200) => res.status(status).json({ success: true, order });

export const list = async (req, res) => res.json({ success: true, ...(await orders.listOrders(req.user, req.validated)) });
export const checkoutInfo = async (req, res) => res.json({ success: true, checkout: await orders.getCheckoutInfo(req.user, req.validated) });
export const get = async (req, res) => send(res, await orders.getOrder(req.user, req.params.id));
// Wahi requestId dobara: 200 + pehla order (duplicate: true); naya: 201
export const place = async (req, res) => {
  const { order, duplicate } = await orders.placeOrder(req.user, req.validated);
  res.status(duplicate ? 200 : 201).json({ success: true, order, duplicate });
};
export const changeStatus = async (req, res) => send(res, await orders.changeStatus(req.user, req.params.id, req.validated));
export const cancel = async (req, res) => send(res, await orders.cancelOrder(req.user, req.params.id, req.validated));
export const discount = async (req, res) => send(res, await orders.setDiscount(req.user, req.params.id, req.validated));
