import * as s from "../services/offer.service.js";

export const list = async (req, res) => res.json({ success: true, ...(await s.listOffers(req.user, req.validated)) });
// Guest: site ki shop (x-shop-id / DEFAULT_SHOP_ID)
export const active = async (req, res) => res.json({ success: true, ...(await s.activeOffers(req.user || { shopId: Number(req.shopId) || null }, req.validated)) });
export const create = async (req, res) => res.status(201).json({ success: true, offer: await s.createOffer(req.user, req.validated) });
export const update = async (req, res) => res.json({ success: true, offer: await s.updateOffer(req.user, req.params.id, req.validated) });
export const remove = async (req, res) => res.json({ success: true, ...(await s.deleteOffer(req.user, req.params.id)) });
