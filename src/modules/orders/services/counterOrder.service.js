import { QueryTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import { Order, OrderItem, OrderStatusHistory } from "../models/index.js";
import { applyStockMovement } from "../../inventory/index.js";
import { calcOrder, applyStatus } from "./order.service.js";

// Counter (POS) ka bill = wahi Order (channel "pos"), taaki payment, invoice, khata, reports sab wahi rahein.
// Farak: maal turant ghatta hai (grahak ke haath mein hai), reserve nahi. Paisa poora -> DELIVERED + invoice.
// Online payment atka / band hua -> order PENDING rehta hai; radd karne par maal usi batch mein wapas (order.service).

/**
 * Order + lines + stock (-), bulane wale ki transaction mein (stock rows pehle se LOCK).
 *   lines: [{ productId, variantId, productName, variantName, sku, unit, image, quantity, unitPrice, gstRate, taxInclusive, allocations: [{ batchId, quantity }] }]
 */
export const createCounterOrder = async (actor, { shop, requestId, lines, discount = 0, customer, paymentMethod, note }, { transaction }) => {
  const { amounts, totals } = calcOrder(lines, { discount });
  const [{ id }] = await sequelize.query(`SELECT nextval(pg_get_serial_sequence('orders', 'id'))::int AS id`, { type: QueryTypes.SELECT, transaction });
  const address = { name: shop.name, phone: shop.phone, address: shop.address, city: shop.city, state: shop.state, pincode: shop.pincode };
  const order = await Order.create(
    {
      id,
      orderNumber: `AQ-${String(id).padStart(5, "0")}`,
      channel: "pos",
      shopId: shop.id,
      customerId: customer.customerId || null,
      khataAccountId: customer.khataAccountId || null,
      requestId,
      fulfillment: "pickup",
      paymentMethod,
      contactName: customer.name,
      contactPhone: customer.phone || "",
      billingAddress: { name: customer.name, phone: customer.phone || null, address: customer.address || null, city: customer.village || null },
      pickupAddress: address,
      customerNote: note,
      createdBy: actor.id,
      ...totals,
    },
    { transaction }
  );
  await OrderStatusHistory.create({ orderId: id, fromStatus: null, toStatus: "PENDING", changedBy: actor.id }, { transaction });

  for (const [i, { allocations, ...line }] of lines.entries()) {
    const { batches } = await applyStockMovement(
      { shopId: shop.id, variantId: line.variantId, type: "remove", reason: "sale", quantity: line.quantity, allocations, note: order.orderNumber, referenceType: "order", referenceId: id, userId: actor.id },
      { transaction }
    );
    await OrderItem.create({ ...line, orderId: id, ...amounts[i], batches: batches.filter((b) => b.batchId) }, { transaction });
  }
  await order.update({ stockDeducted: true }, { transaction });
  return order;
};

/** Paisa poora aa gaya: PENDING -> CONFIRMED (invoice banta hai) -> DELIVERED. Dobara bulane par kuch nahi. */
export const completeCounterOrder = async (orderId, actor, { transaction }) => {
  const order = await Order.findByPk(orderId, { lock: transaction.LOCK.UPDATE, transaction });
  if (order.channel !== "pos" || ["DELIVERED", "CANCELLED"].includes(order.status)) return;
  if (order.status === "PENDING") await applyStatus(order, "CONFIRMED", actor, null, transaction);
  await applyStatus(order, "DELIVERED", actor, null, transaction);
};
