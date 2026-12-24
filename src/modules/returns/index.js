import router from "./routes/return.routes.js";
import { SalesReturn, SalesReturnItem, PurchaseReturn, PurchaseReturnItem, ShopReturnSetting } from "./models/index.js";

// Purchase & Sales Return: /api/returns
//   supplier ko: stock (-) usi batch se + supplier khata (return) + PO ka baaki
//   grahak se: bikne layak maal wapas usi batch mein + order ka baaki / refund / khata (payments module ke refund records)
// Har shop ka apna switch (ShopReturnSetting). Poora module band: .env mein FEATURE_RETURNS=false
export { SalesReturn, SalesReturnItem, PurchaseReturn, PurchaseReturnItem, ShopReturnSetting };

export default {
  name: "returns",
  basePath: "returns",
  router,
  alwaysEnabled: false,
};
