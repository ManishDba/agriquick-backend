import { isFeatureEnabled } from "../../../config/features.js";
import { salesReport, productSalesReport, categorySalesReport, profitLossReport } from "./sales.service.js";
import { paymentReport } from "./payments.service.js";
import { udharReport } from "./customers.service.js";
import { stockReport } from "./stock.service.js";
import { deliveryReport } from "./delivery.service.js";

// Dashboard: baaki reports ke function hi bulaata hai (har aankda ek hi jagah se, dohraav nahi).
export const overviewReport = async (actor, f) => {
  const [sales, profit, payments, udhar, products, categories, stock, delivery] = await Promise.all([
    salesReport(actor, f),
    profitLossReport(actor, f),
    paymentReport(actor, f),
    udharReport(actor, { ...f, page: 1, limit: 1 }),
    productSalesReport(actor, { ...f, limit: 5, sort: "revenue" }),
    categorySalesReport(actor, f),
    stockReport(actor, f),
    isFeatureEnabled("delivery", actor.role.scope === "platform" ? null : actor.shopId) ? deliveryReport(actor, f) : null,
  ]);
  const kpis = {
    netSales: sales.totals.net,
    orders: sales.totals.orders,
    avgOrder: sales.totals.avgOrder,
    grossProfit: profit.totals.grossProfit,
    expenses: profit.totals.expenses,
    netProfit: profit.totals.netProfit,
    uncostedRevenue: profit.totals.uncostedRevenue,
    collected: payments.totals.net,
    pendingDue: payments.totals.pendingDue,
    udharOutstanding: udhar.totals.outstanding,
    udharOverdue: udhar.totals.overdue,
    lowStock: stock.totals.lowStock,
    outOfStock: stock.totals.outOfStock,
    stockValue: stock.totals.value,
    deliverySuccess: delivery?.totals.successRate ?? null,
  };
  return {
    meta: sales.meta,
    kpis,
    series: sales.rows.map((r) => ({ period: r.period, net: r.net, orders: r.orders })),
    profitSeries: profit.rows.map((r) => ({ period: r.period, grossProfit: r.grossProfit, netProfit: r.netProfit, expenses: r.expenses })),
    topProducts: products.rows,
    categories: categories.rows,
    methods: payments.methods,
    aging: udhar.aging,
    tables: [
      {
        name: "Overview",
        columns: [
          { key: "label", label: "Measure", type: "text" },
          { key: "value", label: "Value", type: "money" },
        ],
        rows: [
          { label: "Net sales", value: kpis.netSales },
          { label: "Gross profit", value: kpis.grossProfit },
          { label: "Expenses", value: kpis.expenses },
          { label: "Net profit", value: kpis.netProfit },
          { label: "Collected (net of refunds)", value: kpis.collected },
          { label: "Pending order payments", value: kpis.pendingDue },
          { label: "Udhar outstanding", value: kpis.udharOutstanding },
          { label: "Stock value (cost)", value: kpis.stockValue },
        ],
      },
      ...sales.tables,
      ...products.tables.map((t) => ({ ...t, name: "Top products", rows: t.rows.slice(0, 5), totals: undefined })),
    ],
  };
};
