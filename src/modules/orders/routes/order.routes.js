import { Router } from "express";
import validate, { validateId } from "../../../middlewares/validate.js";
import { authenticate, authorize, authorizeAny } from "../../authentication/index.js";
import { shopQueryValidator } from "../../cart/validations/cart.validation.js";
import * as v from "../validations/order.validation.js";
import * as orders from "../controllers/order.controller.js";

// /api/orders
//   dekhna: order.view (customer apne, shop admin apni shop ke, platform sab)
//   order dena: order.create (cart se)    sambhalna: order.manage    cancel: dono (niyam service mein)
const router = Router();
router.use(authenticate);

router.get("/", authorize("order.view"), validate(v.listOrdersQuery, "query"), orders.list);
router.get("/checkout", authorize("order.create"), validate(shopQueryValidator, "query"), orders.checkoutInfo);
// Customer ki address book (sirf apni)
router.get("/addresses", authorize("order.create"), orders.addresses);
router.post("/addresses", authorize("order.create"), validate(v.addressValidator), orders.addAddress);
router.patch("/addresses/:addressId", authorize("order.create"), validateId("addressId"), validate(v.addressUpdateValidator), orders.updateAddress);
router.delete("/addresses/:addressId", authorize("order.create"), validateId("addressId"), orders.deleteAddress);
router.post("/", authorize("order.create"), validate(v.placeOrderValidator), orders.place);
router.get("/:id", authorize("order.view"), validateId(), orders.get);
router.post("/:id/status", authorize("order.manage"), validateId(), validate(v.statusValidator), orders.changeStatus);
router.post("/:id/cancel", authorizeAny("order.manage", "order.create"), validateId(), validate(v.cancelValidator), orders.cancel);
router.patch("/:id/discount", authorize("order.manage"), validateId(), validate(v.discountValidator), orders.discount);

export default router;
