import * as orders from "../services/order.service.js";
import * as addressBook from "../services/address.service.js";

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

// Address book (customer)
export const addresses = async (req, res) => res.json({ success: true, addresses: await addressBook.listAddresses(req.user) });
export const addAddress = async (req, res) => res.status(201).json({ success: true, address: await addressBook.createAddress(req.user, req.validated) });
export const updateAddress = async (req, res) => res.json({ success: true, address: await addressBook.updateAddress(req.user, req.params.addressId, req.validated) });
export const deleteAddress = async (req, res) => res.json({ success: true, ...(await addressBook.deleteAddress(req.user, req.params.addressId)) });
