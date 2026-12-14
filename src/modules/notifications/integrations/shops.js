import { onShopStatusChange } from "../../shops/index.js";
import { notifyShopUsers } from "../services/notification.service.js";

// Super admin ne shop band / suspend / chalu ki -> shop ke admins (shop.update) ko suchna (email bhi: login band ho sakta hai)
export const registerShopNotifications = () => {
  onShopStatusChange(async ({ shop, status, reason }) => {
    await notifyShopUsers(shop.id, "shop.update", {
      type: "shop.status",
      link: "/dashboard/shops",
      data: { shopId: shop.id, shopName: shop.name, status, reason: reason || "" },
      dedupeKey: `shop:${shop.id}:status:${status}:${Date.now()}`,
    });
  });
};
