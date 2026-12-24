import { QueryTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import { reportScope, shopFilter, istDate, periodSql, periodKeys, todayInIndia, money } from "./scope.js";

// Payment tareeke (payments: SUCCESS payment / refund, PENDING / FAILED koshishein) + baaki paisa wale orders.
// Order ka baaki = grand_total - amount_paid (amount_paid payments module hi rakhta hai: SUCCESS - refunds).

const query = (sql, replacements) => sequelize.query(sql, { replacements, type: QueryTypes.SELECT });

export const paymentReport = async (actor, f) => {
  const scope = await reportScope(actor, f.shopId);
  const r = { from: f.from, to: f.to, shopId: scope.shopId, today: todayInIndia() };
  const inRange = `pm.payment_date BETWEEN :from AND :to${shopFilter(scope, "pm.shop_id")}${f.method ? " AND pm.method = :method" : ""}`;
  if (f.method) r.method = f.method;
  const [methods, statuses, trend, pending, [pendingTotals]] = await Promise.all([
    query(
      `SELECT pm.method,
              COUNT(*) FILTER (WHERE pm.type = 'payment')::int AS payments, COALESCE(SUM(pm.amount) FILTER (WHERE pm.type = 'payment'), 0) AS collected,
              COUNT(*) FILTER (WHERE pm.type = 'refund')::int AS refunds, COALESCE(SUM(pm.amount) FILTER (WHERE pm.type = 'refund'), 0) AS refunded
       FROM payments pm WHERE pm.status = 'SUCCESS' AND ${inRange} GROUP BY 1 ORDER BY 3 DESC`,
      r
    ),
    query(`SELECT pm.status, pm.type, COUNT(*)::int AS count, SUM(pm.amount) AS amount FROM payments pm WHERE ${inRange} GROUP BY 1, 2`, r),
    query(
      `SELECT ${periodSql("pm.payment_date", f.groupBy)} AS period,
              COALESCE(SUM(pm.amount) FILTER (WHERE pm.type = 'payment'), 0) AS collected, COALESCE(SUM(pm.amount) FILTER (WHERE pm.type = 'refund'), 0) AS refunded
       FROM payments pm WHERE pm.status = 'SUCCESS' AND ${inRange} GROUP BY 1`,
      r
    ),
    // Aaj tak baaki (tareekh filter nahi: jo paisa abhi aana hai)
    query(
      `SELECT o.id, o.order_number AS "orderNumber", o.contact_name AS "customer", o.contact_phone AS phone, o.status, o.payment_method AS "paymentMethod",
              o.grand_total AS total, o.amount_paid AS paid, o.grand_total - o.return_total - o.amount_paid AS due,
              (CAST(:today AS date) - ${istDate("o.created_at")})::int AS "ageDays"
       FROM orders o WHERE o.status <> 'CANCELLED' AND o.grand_total - o.return_total - o.amount_paid > 0.001${shopFilter(scope, "o.shop_id")}
       ORDER BY o.created_at ASC LIMIT 500`,
      r
    ),
    query(`SELECT COUNT(*)::int AS orders, COALESCE(SUM(o.grand_total - o.return_total - o.amount_paid), 0) AS due FROM orders o WHERE o.status <> 'CANCELLED' AND o.grand_total - o.return_total - o.amount_paid > 0.001${shopFilter(scope, "o.shop_id")}`, r),
  ]);
  const methodRows = methods.map((m) => ({ method: m.method, payments: m.payments, collected: money(m.collected), refunds: m.refunds, refunded: money(m.refunded), net: money(m.collected - m.refunded) }));
  const byT = new Map(trend.map((x) => [x.period, x]));
  const series = periodKeys(f.from, f.to, f.groupBy).map((period) => ({ period, collected: money(byT.get(period)?.collected), refunded: money(byT.get(period)?.refunded) }));
  const statusRows = statuses.map((s) => ({ status: s.status, type: s.type, count: s.count, amount: money(s.amount) }));
  const pendingRows = pending.map((p) => ({ ...p, total: money(p.total), paid: money(p.paid), due: money(p.due) }));
  const byMethod = {};
  for (const p of pendingRows) byMethod[p.paymentMethod] = money((byMethod[p.paymentMethod] || 0) + p.due);
  const totals = {
    collected: money(methodRows.reduce((s, m) => s + m.collected, 0)),
    refunded: money(methodRows.reduce((s, m) => s + m.refunded, 0)),
    payments: methodRows.reduce((s, m) => s + m.payments, 0),
    failed: statusRows.filter((s) => s.status === "FAILED").reduce((s, x) => s + x.count, 0),
    pendingAttempts: statusRows.filter((s) => s.status === "PENDING").reduce((s, x) => s + x.count, 0),
    pendingOrders: pendingTotals.orders,
    pendingDue: money(pendingTotals.due),
  };
  totals.net = money(totals.collected - totals.refunded);
  return {
    meta: { from: f.from, to: f.to, shopId: scope.shopId, shopName: scope.shopName, platform: scope.platform, groupBy: f.groupBy },
    totals,
    methods: methodRows,
    statuses: statusRows,
    series,
    pending: pendingRows.slice(0, 100),
    pendingByMethod: Object.entries(byMethod).map(([method, due]) => ({ method, due })),
    tables: [
      { name: "By payment method", columns: [{ key: "method", label: "Method", type: "text" }, { key: "payments", label: "Payments", type: "number" }, { key: "collected", label: "Collected", type: "money" }, { key: "refunds", label: "Refunds", type: "number" }, { key: "refunded", label: "Refunded", type: "money" }, { key: "net", label: "Net", type: "money" }], rows: methodRows, totals: { method: "Total", payments: totals.payments, collected: totals.collected, refunded: totals.refunded, net: totals.net } },
      { name: "Pending payments", columns: [{ key: "orderNumber", label: "Order", type: "text" }, { key: "customer", label: "Customer", type: "text" }, { key: "status", label: "Order status", type: "text" }, { key: "paymentMethod", label: "Method", type: "text" }, { key: "total", label: "Total", type: "money" }, { key: "paid", label: "Paid", type: "money" }, { key: "due", label: "Due", type: "money" }, { key: "ageDays", label: "Days", type: "number" }], rows: pendingRows, totals: { orderNumber: "Total", due: totals.pendingDue } },
    ],
  };
};
