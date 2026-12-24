import { Shop } from "../../shops/index.js";
import { User } from "../../authentication/models/index.js";
import { onOrderPlaced, onOrderStatusChange } from "../../orders/index.js";
import { sendNotification, notifyShopUsers } from "../services/notification.service.js";

// Orders -> suchnayein (usi transaction mein; order wapas = suchna bhi nahi)
//   naya order          -> shop ke log (order.manage)
//   status (customer)   -> CONFIRMED, CANCELLED hamesha; READY / OUT_FOR_DELIVERY / DELIVERED tab jab
//                          delivery partner na ho (partner ho to delivery module apni suchna deta hai)
//   customer ne cancel  -> shop ke log
const CUSTOMER_STATUSES = ["CONFIRMED", "READY", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"];
const PARTNER_COVERED = ["READY", "OUT_FOR_DELIVERY", "DELIVERED"];

const shopName = async (shopId, transaction) => (await Shop.findByPk(shopId, { attributes: ["name"], transaction }))?.name || "";
const customerLink = (order) => `/dashboard/orders/details?id=${order.id}`;

export const registerOrderNotifications = () => {
  onOrderPlaced(async ({ order }, { transaction }) => {
    const customer = await User.findByPk(order.customerId, { attributes: ["name"], transaction });
    await notifyShopUsers(
      order.shopId,
      "order.manage",
      {
        type: "order.placed",
        link: customerLink(order),
        data: { orderId: order.id, orderNumber: order.orderNumber, shopName: await shopName(order.shopId, transaction), customerName: customer?.name || order.contactName, amount: Number(order.grandTotal), items: order.itemCount },
        dedupeKey: `order:${order.id}:placed`,
      },
      { transaction }
    );
  });

  onOrderStatusChange(async ({ order, to, actor }, { transaction }) => {
    if (!CUSTOMER_STATUSES.includes(to)) return;
    if (order.channel === "pos") return; // counter bill: grahak saamne khada hai (payment ki suchna phir bhi jaati hai)
    const shop = await shopName(order.shopId, transaction);
    const data = { orderId: order.id, orderNumber: order.orderNumber, shopName: shop };

    // Customer ne khud cancel kiya -> use nahi, shop ko
    if (to === "CANCELLED" && actor?.id === order.customerId) {
      await notifyShopUsers(order.shopId, "order.manage", { type: "order.cancelled", link: customerLink(order), data: { ...data, customerName: order.contactName, reason: order.cancelReason }, dedupeKey: `order:${order.id}:cancelled` }, { transaction });
      return;
    }
    if (PARTNER_COVERED.includes(to) && order.deliveryPartnerId) return;
    if (to === "READY" && order.fulfillment !== "pickup") return; // ghar delivery: andar ka kadam
    await sendNotification(
      {
        event: "order.status",
        variant: to,
        userId: order.customerId,
        shopId: order.shopId,
        data: { ...data, status: to, reason: to === "CANCELLED" ? order.cancelReason : null },
        link: customerLink(order),
        to: { phone: order.contactPhone },
        dedupeKey: `order:${order.id}:status:${to}`,
      },
      { transaction }
    );
  });
};
