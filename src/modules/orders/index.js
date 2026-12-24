import router from "./routes/order.routes.js";
import { Order, OrderItem, OrderStatusHistory } from "./models/index.js";
import { onOrderStatusChange, onOrderPlaced } from "./services/orderEvents.js";
import { deliveryStatusChange, deliveryFailedReturn, getOrder, listOrders } from "./services/order.service.js";
import { createCounterOrder, completeCounterOrder } from "./services/counterOrder.service.js";

// Order Management: /api/orders (cart se order, status + itihaas, pickup / ghar delivery).
// Stock: inventory (reserve -> bikri / wapas); cart: cart module; payment ka hisaab: payments module (aage).
// Band: .env mein FEATURE_ORDERS=false
// Invoices jaise modules: onOrderStatusChange(listener) -> status badalne par (usi transaction mein)
// Notifications jaise modules: onOrderPlaced(listener) -> naya order (usi transaction mein)
// POS module: createCounterOrder (counter bill, stock turant ghata), completeCounterOrder (paisa poora -> DELIVERED + invoice)
// Delivery module: deliveryStatusChange (partner: nikla / pahuncha), deliveryFailedReturn (fail -> maal wapas, READY)
export { Order, OrderItem, OrderStatusHistory, onOrderStatusChange, onOrderPlaced, deliveryStatusChange, deliveryFailedReturn, getOrder, listOrders, createCounterOrder, completeCounterOrder };

export default {
  name: "orders",
  basePath: "orders",
  router,
  alwaysEnabled: false,
};
