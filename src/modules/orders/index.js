import router from "./routes/order.routes.js";
import { Order, OrderItem, OrderStatusHistory } from "./models/index.js";
import { onOrderStatusChange } from "./services/orderEvents.js";
import { deliveryStatusChange, deliveryFailedReturn, getOrder } from "./services/order.service.js";

// Order Management: /api/orders (cart se order, status + itihaas, pickup / ghar delivery).
// Stock: inventory (reserve -> bikri / wapas); cart: cart module; payment ka hisaab: payments module (aage).
// Band: .env mein FEATURE_ORDERS=false
// Invoices jaise modules: onOrderStatusChange(listener) -> status badalne par (usi transaction mein)
// Delivery module: deliveryStatusChange (partner: nikla / pahuncha), deliveryFailedReturn (fail -> maal wapas, READY)
export { Order, OrderItem, OrderStatusHistory, onOrderStatusChange, deliveryStatusChange, deliveryFailedReturn, getOrder };

export default {
  name: "orders",
  basePath: "orders",
  router,
  alwaysEnabled: false,
};
