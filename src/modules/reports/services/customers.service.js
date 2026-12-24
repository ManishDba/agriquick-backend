import { QueryTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import { loadAccountViews } from "../../khata/index.js";
import { SALE_STATUSES, AGING_BUCKETS } from "../config/report.options.js";
import { reportScope, shopFilter, istRange, todayInIndia, money } from "./scope.js";

// Customer-wise khareed (orders) + udhar (khata ka hisaab loadAccountViews se: FIFO due / overdue, dobara nahi).

const match = (q, ...fields) => !q || fields.some((x) => x && String(x).toLowerCase().includes(q));

export const customerReport = async (actor, f) => {
  const scope = await reportScope(actor, f.shopId);
  const [orders, views] = await Promise.all([
    sequelize.query(
      `SELECT o.customer_id AS "customerId", CASE WHEN o.customer_id IS NULL THEN 'Counter sale (walk-in)' ELSE u.name END AS name, u.phone, u.email,
              COUNT(*)::int AS orders, SUM(o.grand_total) AS purchases, SUM(o.amount_paid) AS paid,
              SUM(GREATEST(o.grand_total - o.return_total - o.amount_paid, 0)) AS "orderDue", MAX(o.created_at) AS "lastOrderAt"
       FROM orders o LEFT JOIN users u ON u.id = o.customer_id
       WHERE o.status IN (:saleStatuses) AND ${istRange("o.created_at")}${shopFilter(scope, "o.shop_id")}
       GROUP BY o.customer_id, u.name, u.phone, u.email`,
      { replacements: { from: f.from, to: f.to, shopId: scope.shopId, saleStatuses: SALE_STATUSES }, type: QueryTypes.SELECT }
    ),
    loadAccountViews(scope.shopId ? { shopId: scope.shopId } : {}),
  ]);
  // Ek customer ke kai shops mein khate ho sakte hain (platform): jodo
  const udhar = new Map();
  for (const v of views) {
    if (!v.customer?.id) continue;
    const u = udhar.get(v.customer.id) || { outstanding: 0, overdue: 0 };
    udhar.set(v.customer.id, { outstanding: u.outstanding + v.balance.outstanding, overdue: u.overdue + v.balance.overdue });
  }
  const q = (f.search || "").toLowerCase();
  const rows = orders
    .map((o) => ({
      customerId: o.customerId,
      name: o.name,
      phone: o.phone,
      orders: o.orders,
      purchases: money(o.purchases),
      paid: money(o.paid),
      orderDue: money(o.orderDue),
      udharOutstanding: money(udhar.get(o.customerId)?.outstanding),
      udharOverdue: money(udhar.get(o.customerId)?.overdue),
      lastOrderAt: o.lastOrderAt,
    }))
    .filter((r) => match(q, r.name, r.phone))
    .sort((a, b) => (f.sort === "udhar" ? b.udharOutstanding - a.udharOutstanding : f.sort === "orders" ? b.orders - a.orders : b.purchases - a.purchases));
  const totals = {
    customers: rows.length,
    orders: rows.reduce((s, r) => s + r.orders, 0),
    purchases: money(rows.reduce((s, r) => s + r.purchases, 0)),
    paid: money(rows.reduce((s, r) => s + r.paid, 0)),
    orderDue: money(rows.reduce((s, r) => s + r.orderDue, 0)),
    udharOutstanding: money(rows.reduce((s, r) => s + r.udharOutstanding, 0)),
  };
  const start = (f.page - 1) * f.limit;
  return {
    meta: { from: f.from, to: f.to, shopId: scope.shopId, shopName: scope.shopName, platform: scope.platform },
    totals,
    rows: rows.slice(start, start + f.limit),
    pagination: { page: f.page, limit: f.limit, total: rows.length, pages: Math.max(1, Math.ceil(rows.length / f.limit)) },
    tables: [
      {
        name: "Customer purchases",
        columns: [
          { key: "name", label: "Customer", type: "text" },
          { key: "phone", label: "Phone", type: "text" },
          { key: "orders", label: "Orders", type: "number" },
          { key: "purchases", label: "Purchases", type: "money" },
          { key: "paid", label: "Paid", type: "money" },
          { key: "orderDue", label: "Order due", type: "money" },
          { key: "udharOutstanding", label: "Udhar outstanding", type: "money" },
          { key: "udharOverdue", label: "Udhar overdue", type: "money" },
        ],
        rows,
        totals: { name: "Total", ...totals },
      },
    ],
  };
};

/** Baaki udhar (aaj tak): har khata + umar ke hisaab se (overdue din) */
export const udharReport = async (actor, f) => {
  const scope = await reportScope(actor, f.shopId);
  const views = (await loadAccountViews({ ...(scope.shopId ? { shopId: scope.shopId } : {}) })).filter((v) => v.balance.outstanding > 0);
  const q = (f.search || "").toLowerCase();
  const rows = views
    .filter((v) => match(q, v.name, v.phone, v.village))
    .map((v) => ({
      accountId: v.id,
      name: v.name,
      phone: v.phone,
      village: v.village,
      shop: v.shop?.name || null,
      customerId: v.customer?.id || null,
      outstanding: money(v.balance.outstanding),
      overdue: money(v.balance.overdue),
      overdueDays: v.balance.overdueDays || 0,
      nextDueDate: v.balance.nextDueDate || null,
    }))
    .sort((a, b) => b.overdueDays - a.overdueDays || b.outstanding - a.outstanding);
  const aging = AGING_BUCKETS.map((b) => {
    const list = rows.filter((r) => (b.key === "current" ? r.overdue <= 0 : r.overdue > 0 && r.overdueDays >= b.min && r.overdueDays <= b.max));
    return { bucket: b.key, accounts: list.length, amount: money(list.reduce((s, r) => s + (b.key === "current" ? r.outstanding : r.overdue), 0)) };
  });
  const totals = { accounts: rows.length, outstanding: money(rows.reduce((s, r) => s + r.outstanding, 0)), overdue: money(rows.reduce((s, r) => s + r.overdue, 0)) };
  const start = (f.page - 1) * f.limit;
  return {
    meta: { shopId: scope.shopId, shopName: scope.shopName, platform: scope.platform, asOf: todayInIndia() },
    totals,
    aging,
    rows: rows.slice(start, start + f.limit),
    pagination: { page: f.page, limit: f.limit, total: rows.length, pages: Math.max(1, Math.ceil(rows.length / f.limit)) },
    tables: [
      {
        name: "Outstanding udhar",
        columns: [
          { key: "name", label: "Account", type: "text" },
          { key: "phone", label: "Phone", type: "text" },
          { key: "village", label: "Village", type: "text" },
          { key: "outstanding", label: "Outstanding", type: "money" },
          { key: "overdue", label: "Overdue", type: "money" },
          { key: "overdueDays", label: "Days overdue", type: "number" },
          { key: "nextDueDate", label: "Next due", type: "date" },
        ],
        rows,
        totals: { name: "Total", ...totals },
      },
      { name: "Ageing", columns: [{ key: "bucket", label: "Days overdue", type: "text" }, { key: "accounts", label: "Accounts", type: "number" }, { key: "amount", label: "Amount", type: "money" }], rows: aging },
    ],
  };
};
