import router from "./routes/report.routes.js";
import { Expense } from "./models/index.js";

// Reports & Analytics: /api/reports (bikri, kharid, kharche, product / category, profit & loss, stock,
// customer + udhar, payments, delivery) + PDF / Excel export. Sirf padhta hai - hisaab doosre modules ke
// data / functions se (inventory ka low stock, khata ka FIFO udhar, payments ka amount_paid).
// Kharche (expenses) ka chhota register yahin (P&L ke liye). Band: FEATURE_REPORTS=false
export { Expense };

export default {
  name: "reports",
  basePath: "reports",
  router,
  alwaysEnabled: false,
};
