import { Shop } from "../../shops/index.js";
import { onPaymentCompleted } from "../../payments/index.js";
import { sendNotification } from "../services/notification.service.js";

// Payments -> customer ko suchna (paisa mila / wapas). Udhaar (khata) payment par nahi: wo paisa nahi, udhar hai.
export const registerPaymentNotifications = () => {
  onPaymentCompleted(async ({ payment, order }, { transaction }) => {
    if (payment.method === "UDHAAR" || payment.status !== "SUCCESS") return;
    const shop = await Shop.findByPk(payment.shopId, { attributes: ["name"], transaction });
    const refund = payment.type === "refund";
    await sendNotification(
      {
        event: refund ? "payment.refunded" : "payment.received",
        userId: payment.customerId,
        shopId: payment.shopId,
        data: { paymentId: payment.id, orderId: payment.orderId, orderNumber: order?.orderNumber || "", shopName: shop?.name || "", amount: Number(payment.amount), number: payment.number, method: payment.method },
        link: `/dashboard/orders/details?id=${payment.orderId}`,
        to: order?.contactPhone ? { phone: order.contactPhone } : {},
        dedupeKey: `payment:${payment.id}:${refund ? "refunded" : "received"}`,
      },
      { transaction }
    );
  });
};
