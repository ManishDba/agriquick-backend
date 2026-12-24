import { onBatchesExpiring } from "../../inventory/index.js";
import { notifyShopUsers } from "../services/notification.service.js";

// Batch 30 / 15 / 7 din mein khatam ya khatam ho gaya -> shop ke stock sambhalne wale (inventory.manage). Usi transaction mein.
const MAX_NAMES = 3;

export const registerStockNotifications = () => {
  onBatchesExpiring(async ({ shopId, days, batches }, { transaction }) => {
    const names = [...new Set(batches.map((b) => b.productName))];
    const products = names.slice(0, MAX_NAMES).join(", ") + (names.length > MAX_NAMES ? ` +${names.length - MAX_NAMES}` : "");
    await notifyShopUsers(
      shopId,
      "inventory.manage",
      {
        type: days === 0 ? "stock.expired" : "stock.expiring",
        link: `/dashboard/inventory/batches?status=${days === 0 ? "expired" : "expiring"}`,
        data: { count: batches.length, days, products },
        dedupeKey: `expiry:${days}:${Math.min(...batches.map((b) => b.id))}:${Date.now()}`, // dohraav batch ke nishaan (expiryAlertStage) se rukta hai
      },
      { transaction }
    );
  });
};
