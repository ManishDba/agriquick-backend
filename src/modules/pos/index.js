import sequelize from "../../config/db.js";
import { logger } from "../../core/logger.js";
import router from "./routes/pos.routes.js";
import { Order, completeCounterOrder } from "../orders/index.js";
import { onPaymentCompleted } from "../payments/index.js";

// Counter billing (POS): /api/pos (barcode scan, batch, bill). Koi apni table nahi: order (channel "pos") + stock + payment +
// invoice + khata wahi. Radd (paisa aane se pehle): POST /api/orders/:id/cancel -> maal usi batch mein wapas.
// Band: .env mein FEATURE_POS=false

// Paisa poora aaya (cash / udhaar / gateway / webhook - koi bhi raasta) -> bill poora: invoice + DELIVERED
onPaymentCompleted(async ({ payment, order, actor }, { transaction }) => {
  if (payment.type !== "payment" || order?.channel !== "pos") return;
  const fresh = await Order.findByPk(order.id, { attributes: ["id", "paymentStatus", "createdBy"], transaction });
  if (fresh.paymentStatus !== "PAID") return;
  const by = actor || { id: fresh.createdBy };
  if (payment.method !== "ONLINE") return completeCounterOrder(order.id, by, { transaction });
  // Gateway ka paisa sach mein aa chuka: bill poora karne mein galti ho to bhi payment ka record bachna chahiye
  try {
    await sequelize.transaction({ transaction }, (t) => completeCounterOrder(order.id, by, { transaction: t }));
  } catch (err) {
    logger.error("POS sale paid online but could not be completed", { orderId: order.id, error: err.message });
  }
});

export default {
  name: "pos",
  basePath: "pos",
  router,
  alwaysEnabled: false,
};
