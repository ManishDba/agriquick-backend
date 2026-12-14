import * as sales from "../services/sales.service.js";
import * as purchases from "../services/purchases.service.js";
import { stockReport } from "../services/stock.service.js";
import { customerReport, udharReport } from "../services/customers.service.js";
import { paymentReport } from "../services/payments.service.js";
import { deliveryReport } from "../services/delivery.service.js";
import { overviewReport } from "../services/overview.service.js";
import { reportPdf, reportXlsx, exportFilename } from "../services/export.service.js";

// Report ka naam -> function (API + export dono yahi)
export const RUNNERS = {
  overview: overviewReport,
  sales: sales.salesReport,
  shops: sales.shopSalesReport,
  products: sales.productSalesReport,
  categories: sales.categorySalesReport,
  profit: sales.profitLossReport,
  purchases: purchases.purchaseReport,
  expenses: purchases.expenseReport,
  stock: stockReport,
  customers: customerReport,
  udhar: udharReport,
  payments: paymentReport,
  delivery: deliveryReport,
};

/** JSON (tables bhi: frontend wahi table dikhata hai jo PDF / Excel mein jaati hai) */
export const run = (name) => async (req, res) => {
  const data = await RUNNERS[name](req.user, req.validated);
  res.set("Cache-Control", "private, no-store");
  res.json({ success: true, report: name, ...data });
};

export const exportReport = async (req, res) => {
  const { report } = req.params;
  const { format, download, ...filters } = req.validated;
  const data = await RUNNERS[report](req.user, filters);
  const buffer = format === "xlsx" ? reportXlsx(data) : await reportPdf(report, data);
  res.set({
    "Content-Type": format === "xlsx" ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : "application/pdf",
    "Content-Length": String(buffer.length),
    "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${exportFilename(report, data.meta, format)}"`,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.send(buffer);
};

// Kharche
export const listExpenses = async (req, res) => res.json({ success: true, ...(await purchases.listExpenses(req.user, req.validated)) });
export const createExpense = async (req, res) => res.status(201).json({ success: true, expense: await purchases.createExpense(req.user, req.validated) });
export const updateExpense = async (req, res) => res.json({ success: true, expense: await purchases.updateExpense(req.user, req.params.id, req.validated) });
export const deleteExpense = async (req, res) => res.json({ success: true, ...(await purchases.deleteExpense(req.user, req.params.id)) });
