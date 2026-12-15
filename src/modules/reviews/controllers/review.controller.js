import * as s from "../services/review.service.js";

const images = (req) => req.images?.images || [];

export const summary = async (req, res) => res.json({ success: true, ...(await s.summaries(req.validated)) });
export const productReviews = async (req, res) => res.json({ success: true, ...(await s.listProductReviews(req.user || { id: null }, req.params.productId, req.validated)) });
export const eligible = async (req, res) => res.json({ success: true, ...(await s.eligiblePurchases(req.user, req.validated)) });
export const mine = async (req, res) => res.json({ success: true, ...(await s.listMine(req.user, req.validated)) });
export const create = async (req, res) => res.status(201).json({ success: true, review: await s.createReview(req.user, req.validated, images(req)) });
export const update = async (req, res) => res.json({ success: true, review: await s.updateReview(req.user, req.params.id, req.validated, images(req)) });
export const remove = async (req, res) => res.json({ success: true, ...(await s.deleteReview(req.user, req.params.id)) });
export const manage = async (req, res) => res.json({ success: true, ...(await s.listForManage(req.user, req.validated)) });
export const reply = async (req, res) => res.json({ success: true, review: await s.replyToReview(req.user, req.params.id, req.validated) });
export const removeReply = async (req, res) => res.json({ success: true, review: await s.removeReply(req.user, req.params.id) });
export const moderate = async (req, res) => res.json({ success: true, review: await s.moderateReview(req.user, req.params.id, req.validated) });
