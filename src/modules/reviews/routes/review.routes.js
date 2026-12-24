import { Router } from "express";
import validate, { validateId } from "../../../middlewares/validate.js";
import { imagesUpload } from "../../../middlewares/upload.js";
import { authenticate, authorize, authorizeAny } from "../../authentication/index.js";
import { optionalAuthenticate } from "../../authentication/middlewares/authenticate.js";
import { LIMITS } from "../config/review.options.js";
import * as v from "../validations/review.validation.js";
import * as c from "../controllers/review.controller.js";

// /api/reviews
//   padhna (product ke reviews, rating ka saar): sab - guest bhi (dukan bina login dekh sakte hain)
//   likhna / badalna / mitana (apna, sirf poore hue order par): review.create (customer)
//   shop ke reviews + jawab: review.reply (shop admin, apni shop); chhupana / dikhana: review.moderate (super admin)
const router = Router();

// Public (guest bhi): sirf chhape hue reviews; login ho to apna (abhi chhupa) bhi
router.get("/summary", optionalAuthenticate, validate(v.summaryQuery, "query"), c.summary);
router.get("/products/:productId", optionalAuthenticate, validateId("productId"), validate(v.productListQuery, "query"), c.productReviews);

router.use(authenticate);
const upload = imagesUpload([{ name: "images", maxCount: LIMITS.images }]);
const customer = authorize("review.create");
router.get("/eligible", customer, validate(v.eligibleQuery, "query"), c.eligible);
router.get("/mine", customer, validate(v.mineQuery, "query"), c.mine);
router.post("/", customer, upload, validate(v.createValidator), c.create);
router.patch("/:id", customer, validateId(), upload, validate(v.updateValidator), c.update);
router.delete("/:id", customer, validateId(), c.remove);

router.get("/", authorizeAny("review.reply", "review.moderate"), validate(v.manageQuery, "query"), c.manage);
router.put("/:id/reply", authorize("review.reply"), validateId(), validate(v.replyValidator), c.reply);
router.delete("/:id/reply", authorize("review.reply"), validateId(), c.removeReply);
router.patch("/:id/moderation", authorize("review.moderate"), validateId(), validate(v.moderationValidator), c.moderate);

export default router;
