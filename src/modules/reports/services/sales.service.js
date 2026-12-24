import { QueryTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import { descendantIds } from "../../categories/index.js";
import { SALE_STATUSES } from "../config/report.options.js";
import { reportScope, shopFilter, istDate, istRange, periodSql, periodKeys, money, qty, pct } from "./scope.js";

// Bikri, product / category-wise bikri, profit & loss - sab EK hi hisaab se:
//   bikri wale orders  = SALE_STATUSES (pakke), order ki tareekh IST mein (saleOrdersWhere)
//   order lines        = order_items (taxable = GST ke bina, discount ke baad)
//   asli kharid ka daam = COST_CTE: shop + pack ka weighted average (aaye maal ki maatra x PO line ka taxable / maatra),
//                         period ke aakhri din tak aaya maal. Jis pack ka koi purchase nahi -> "kharid ka daam nahi" (alag dikhta).
//   refund             = payments (type refund, SUCCESS) us din ka + maal wapsi jo order ke baaki se ghati (paisa nahi lauta);
//                         P&L mein GST ke bina hissa (order ke anupaat se)
//   wapas aaya maal    = stock mein lauta (RESTOCKED) uski lagat P&L ki lagat se ghatti hai, wapsi ke din

const query = (sql, replacements) => sequelize.query(sql, { replacements, type: QueryTypes.SELECT });

export const COST_CTE = `cost AS (
  SELECT r.shop_id, ri.variant_id,
         SUM(ri.quantity * poi.taxable_amount / NULLIF(poi.quantity, 0)) / NULLIF(SUM(ri.quantity), 0) AS unit_cost
  FROM purchase_receipt_items ri
  JOIN purchase_receipts r ON r.id = ri.receipt_id
  JOIN purchase_order_items poi ON poi.id = ri.purchase_order_item_id
  WHERE r.received_date <= CAST(:to AS date)
  GROUP BY r.shop_id, ri.variant_id)`;

const saleOrdersWhere = (scope) => `o.status IN (:saleStatuses) AND ${istRange("o.created_at")}${shopFilter(scope, "o.shop_id")}`;

const LINES_CTE = (scope) => `lines AS (
  SELECT o.id AS order_id, o.shop_id, ${istDate("o.created_at")} AS day,
         oi.product_id, oi.product_name, oi.quantity, oi.taxable_amount AS taxable, oi.gst_amount AS gst, oi.line_total,
         c.unit_cost, CASE WHEN c.unit_cost IS NULL THEN NULL ELSE oi.quantity * c.unit_cost END AS cogs
  FROM order_items oi
  JOIN orders o ON o.id = oi.order_id
  LEFT JOIN cost c ON c.shop_id = o.shop_id AND c.variant_id = oi.variant_id
  WHERE ${saleOrdersWhere(scope)})`;

const base = (scope, { from, to }) => ({ from, to, shopId: scope.shopId, saleStatuses: SALE_STATUSES });
const meta = (scope, f, extra = {}) => ({ from: f.from, to: f.to, shopId: scope.shopId, shopName: scope.shopName, platform: scope.platform, ...extra });

// ---------- bikri (period-wise) ----------
const salesRows = async (scope, f) => {
  const r = base(scope, f);
  const p = periodSql(istDate("o.created_at"), f.groupBy);
  const [orders, refunds] = await Promise.all([
    query(
      `SELECT ${p} AS period, COUNT(*)::int AS orders, SUM(o.item_count)::int AS items,
              SUM(o.subtotal) AS gross, SUM(o.discount_total) AS discount, SUM(o.taxable_total) AS taxable, SUM(o.gst_total) AS gst,
              SUM(o.delivery_charge) AS delivery, SUM(o.grand_total) AS total
       FROM orders o WHERE ${saleOrdersWhere(scope)} GROUP BY 1`,
      r
    ),
    query(
      `SELECT x.period, SUM(x.amount) AS refunds, SUM(x.ex_gst) AS refunds_ex_gst FROM (
         SELECT ${periodSql("pm.payment_date", f.groupBy)} AS period, pm.amount, pm.amount * (o.grand_total - o.gst_total) / NULLIF(o.grand_total, 0) AS ex_gst
         FROM payments pm JOIN orders o ON o.id = pm.order_id
         WHERE pm.type = 'refund' AND pm.status = 'SUCCESS' AND pm.payment_date BETWEEN :from AND :to${shopFilter(scope, "pm.shop_id")}
         UNION ALL
         SELECT ${periodSql("sr.return_date", f.groupBy)}, sr.due_adjusted, sr.due_adjusted * sr.taxable_total / NULLIF(sr.total_amount, 0)
         FROM sales_returns sr WHERE sr.due_adjusted > 0 AND sr.return_date BETWEEN :from AND :to${shopFilter(scope, "sr.shop_id")}
       ) x GROUP BY 1`,
      r
    ),
  ]);
  const byO = new Map(orders.map((x) => [x.period, x]));
  const byR = new Map(refunds.map((x) => [x.period, x]));
  return periodKeys(f.from, f.to, f.groupBy).map((period) => {
    const o = byO.get(period) || {};
    const rf = byR.get(period) || {};
    const total = money(o.total);
    const refundsAmt = money(rf.refunds);
    return {
      period,
      orders: o.orders || 0,
      items: o.items || 0,
      gross: money(o.gross),
      discount: money(o.discount),
      taxable: money(o.taxable),
      gst: money(o.gst),
      delivery: money(o.delivery),
      total,
      refunds: refundsAmt,
      refundsExGst: money(rf.refunds_ex_gst),
      net: money(total - refundsAmt),
      avgOrder: o.orders ? money(total / o.orders) : 0,
    };
  });
};

const sumRows = (rows, keys) => Object.fromEntries(keys.map((k) => [k, money(rows.reduce((s, r) => s + Number(r[k] || 0), 0))]));

export const salesReport = async (actor, f) => {
  const scope = await reportScope(actor, f.shopId);
  const rows = await salesRows(scope, f);
  const totals = sumRows(rows, ["orders", "items", "gross", "discount", "taxable", "gst", "delivery", "total", "refunds", "net"]);
  totals.avgOrder = totals.orders ? money(totals.total / totals.orders) : 0;
  return {
    meta: meta(scope, f, { groupBy: f.groupBy }),
    totals,
    rows,
    tables: [
      {
        name: "Sales",
        columns: [
          { key: "period", label: "Period", type: "text" },
          { key: "orders", label: "Orders", type: "number" },
          { key: "gross", label: "Gross", type: "money" },
          { key: "discount", label: "Discount", type: "money" },
          { key: "taxable", label: "Taxable", type: "money" },
          { key: "gst", label: "GST", type: "money" },
          { key: "delivery", label: "Delivery", type: "money" },
          { key: "total", label: "Total", type: "money" },
          { key: "refunds", label: "Refunds", type: "money" },
          { key: "net", label: "Net sales", type: "money" },
        ],
        rows,
        totals: { period: "Total", ...totals },
      },
    ],
  };
};

// ---------- shop-wise (platform) ----------
export const shopSalesReport = async (actor, f) => {
  const scope = await reportScope(actor, f.shopId);
  const rows = await query(
    `SELECT o.shop_id AS "shopId", s.name, COUNT(*)::int AS orders, SUM(o.grand_total) AS total, SUM(o.grand_total - o.gst_total) AS revenue
     FROM orders o JOIN shops s ON s.id = o.shop_id WHERE ${saleOrdersWhere(scope)} GROUP BY o.shop_id, s.name ORDER BY 4 DESC`,
    base(scope, f)
  );
  const list = rows.map((r) => ({ shopId: r.shopId, name: r.name, orders: r.orders, total: money(r.total), revenue: money(r.revenue) }));
  const totals = sumRows(list, ["orders", "total", "revenue"]);
  return {
    meta: meta(scope, f),
    totals,
    rows: list,
    tables: [{ name: "Sales by shop", columns: [{ key: "name", label: "Shop", type: "text" }, { key: "orders", label: "Orders", type: "number" }, { key: "revenue", label: "Sales ex-GST", type: "money" }, { key: "total", label: "Sales incl. GST", type: "money" }], rows: list, totals: { name: "Total", ...totals } }],
  };
};

// ---------- product / category-wise (lines + kharid ka daam) ----------
const profitOf = (x) => {
  const revenue = money(x.revenue);
  const uncosted = money(x.uncosted_revenue);
  const costedRevenue = money(revenue - uncosted);
  const cogs = money(x.cogs);
  const fullyUncosted = qty(x.uncosted_qty) >= qty(x.quantity) && qty(x.quantity) > 0;
  const profit = fullyUncosted ? null : money(costedRevenue - cogs);
  return { revenue, cogs, uncostedRevenue: uncosted, profit, margin: profit === null ? null : pct(profit, costedRevenue) };
};

const groupedLines = async (scope, f, { groupSql, selectSql, whereSql = "", replacements = {} }) =>
  query(
    `WITH ${COST_CTE}, ${LINES_CTE(scope)}
     SELECT ${selectSql}, SUM(l.quantity) AS quantity, COUNT(DISTINCT l.order_id)::int AS orders,
            SUM(l.taxable) AS revenue, SUM(l.gst) AS gst, SUM(l.line_total) AS total, COALESCE(SUM(l.cogs), 0) AS cogs,
            SUM(CASE WHEN l.unit_cost IS NULL THEN l.taxable ELSE 0 END) AS uncosted_revenue,
            SUM(CASE WHEN l.unit_cost IS NULL THEN l.quantity ELSE 0 END) AS uncosted_qty
     FROM lines l
     LEFT JOIN products p ON p.id = l.product_id
     LEFT JOIN categories cat ON cat.id = p.category_id
     WHERE TRUE ${whereSql}
     GROUP BY ${groupSql}
     ORDER BY SUM(l.taxable) DESC`,
    { ...base(scope, f), ...replacements }
  );

const lineTotals = (rows) => {
  const t = sumRows(rows, ["quantity", "orders", "revenue", "gst", "total", "cogs", "uncostedRevenue"]);
  const costed = money(t.revenue - t.uncostedRevenue);
  const profit = rows.some((r) => r.profit !== null) ? money(rows.reduce((s, r) => s + (r.profit || 0), 0)) : null;
  return { ...t, quantity: qty(rows.reduce((s, r) => s + r.quantity, 0)), profit, margin: profit === null ? null : pct(profit, costed) };
};

const LINE_COLUMNS = [
  { key: "quantity", label: "Qty (packs)", type: "number" },
  { key: "orders", label: "Orders", type: "number" },
  { key: "revenue", label: "Sales ex-GST", type: "money" },
  { key: "gst", label: "GST", type: "money" },
  { key: "total", label: "Sales incl. GST", type: "money" },
  { key: "cogs", label: "Purchase cost", type: "money" },
  { key: "profit", label: "Profit", type: "money" },
  { key: "margin", label: "Margin %", type: "percent" },
];

export const productSalesReport = async (actor, f) => {
  const scope = await reportScope(actor, f.shopId);
  const replacements = {};
  let whereSql = "";
  if (f.categoryId) {
    replacements.categoryIds = (await descendantIds(f.categoryId)).concat(-1);
    whereSql += " AND p.category_id IN (:categoryIds)";
  }
  if (f.search) {
    replacements.search = `%${f.search.replace(/[%_\\]/g, "\\$&")}%`;
    whereSql += " AND l.product_name ILIKE :search";
  }
  const raw = await groupedLines(scope, f, {
    selectSql: `l.product_id AS "productId", MAX(l.product_name) AS name, cat.id AS "categoryId", cat.name AS "categoryName"`,
    groupSql: "l.product_id, cat.id, cat.name",
    whereSql,
    replacements,
  });
  const all = raw.map((x) => ({ productId: x.productId, name: x.name, category: x.categoryId ? { id: x.categoryId, name: x.categoryName } : null, quantity: qty(x.quantity), orders: x.orders, gst: money(x.gst), total: money(x.total), ...profitOf(x) }));
  const sorted = f.sort === "quantity" ? [...all].sort((a, b) => b.quantity - a.quantity) : f.sort === "profit" ? [...all].sort((a, b) => (b.profit ?? -Infinity) - (a.profit ?? -Infinity)) : all;
  const totals = lineTotals(all);
  return {
    meta: meta(scope, f),
    totals,
    rows: sorted.slice(0, f.limit),
    count: all.length,
    tables: [{ name: "Product sales", columns: [{ key: "name", label: "Product", type: "text" }, { key: "categoryName", label: "Category", type: "text" }, ...LINE_COLUMNS], rows: sorted.map((r) => ({ ...r, categoryName: r.category?.name || "-" })), totals: { name: "Total", ...totals } }],
  };
};

export const categorySalesReport = async (actor, f) => {
  const scope = await reportScope(actor, f.shopId);
  const raw = await groupedLines(scope, f, { selectSql: `cat.id AS "categoryId", cat.name AS name, COUNT(DISTINCT l.product_id)::int AS products`, groupSql: "cat.id, cat.name" });
  const rows = raw.map((x) => ({ categoryId: x.categoryId, name: x.name || null, products: x.products, quantity: qty(x.quantity), orders: x.orders, gst: money(x.gst), total: money(x.total), ...profitOf(x) }));
  const totals = lineTotals(rows);
  return {
    meta: meta(scope, f),
    totals,
    rows,
    tables: [{ name: "Category sales", columns: [{ key: "label", label: "Category", type: "text" }, { key: "products", label: "Products", type: "number" }, ...LINE_COLUMNS], rows: rows.map((r) => ({ ...r, label: r.name || "Uncategorised" })), totals: { label: "Total", ...totals } }],
  };
};

// ---------- profit & loss ----------
export const profitLossReport = async (actor, f) => {
  const scope = await reportScope(actor, f.shopId);
  const r = base(scope, f);
  const [sales, cogsRows, expenseRows, expenseCats, restocked] = await Promise.all([
    salesRows(scope, f),
    query(
      `WITH ${COST_CTE}, ${LINES_CTE(scope)}
       SELECT ${periodSql("l.day", f.groupBy)} AS period, COALESCE(SUM(l.cogs), 0) AS cogs,
              SUM(CASE WHEN l.unit_cost IS NULL THEN l.taxable ELSE 0 END) AS uncosted
       FROM lines l GROUP BY 1`,
      r
    ),
    query(`SELECT ${periodSql("e.expense_date", f.groupBy)} AS period, SUM(e.amount) AS amount FROM expenses e WHERE e.deleted_at IS NULL AND e.expense_date BETWEEN :from AND :to${shopFilter(scope, "e.shop_id")} GROUP BY 1`, r),
    query(`SELECT e.category, SUM(e.amount) AS amount, COUNT(*)::int AS count FROM expenses e WHERE e.deleted_at IS NULL AND e.expense_date BETWEEN :from AND :to${shopFilter(scope, "e.shop_id")} GROUP BY 1 ORDER BY 2 DESC`, r),
    query(
      `WITH ${COST_CTE}
       SELECT ${periodSql("sr.return_date", f.groupBy)} AS period, SUM(i.quantity * c.unit_cost) AS cost
       FROM sales_return_items i JOIN sales_returns sr ON sr.id = i.sales_return_id JOIN cost c ON c.shop_id = sr.shop_id AND c.variant_id = i.variant_id
       WHERE i.stock_result = 'RESTOCKED' AND sr.return_date BETWEEN :from AND :to${shopFilter(scope, "sr.shop_id")} GROUP BY 1`,
      r
    ),
  ]);
  const byRestock = new Map(restocked.map((x) => [x.period, Number(x.cost)]));
  const byC = new Map(cogsRows.map((x) => [x.period, x]));
  const byE = new Map(expenseRows.map((x) => [x.period, x]));
  const rows = sales.map((s) => {
    const revenue = money(s.total - s.gst); // GST ke bina bikri (delivery charge samet)
    const netRevenue = money(revenue - s.refundsExGst);
    const cogs = money(Number(byC.get(s.period)?.cogs || 0) - (byRestock.get(s.period) || 0));
    const grossProfit = money(netRevenue - cogs);
    const expenses = money(byE.get(s.period)?.amount);
    return { period: s.period, revenue, refunds: s.refundsExGst, netRevenue, cogs, grossProfit, expenses, netProfit: money(grossProfit - expenses), uncostedRevenue: money(byC.get(s.period)?.uncosted) };
  });
  const totals = sumRows(rows, ["revenue", "refunds", "netRevenue", "cogs", "grossProfit", "expenses", "netProfit", "uncostedRevenue"]);
  totals.grossMargin = pct(totals.grossProfit, totals.netRevenue);
  totals.netMargin = pct(totals.netProfit, totals.netRevenue);
  const expensesByCategory = expenseCats.map((x) => ({ category: x.category, amount: money(x.amount), count: x.count }));
  return {
    meta: meta(scope, f, { groupBy: f.groupBy }),
    totals,
    rows,
    expensesByCategory,
    tables: [
      {
        name: "Profit and loss",
        columns: [
          { key: "period", label: "Period", type: "text" },
          { key: "revenue", label: "Sales ex-GST", type: "money" },
          { key: "refunds", label: "Refunds ex-GST", type: "money" },
          { key: "netRevenue", label: "Net revenue", type: "money" },
          { key: "cogs", label: "Purchase cost", type: "money" },
          { key: "grossProfit", label: "Gross profit", type: "money" },
          { key: "expenses", label: "Expenses", type: "money" },
          { key: "netProfit", label: "Net profit", type: "money" },
        ],
        rows,
        totals: { period: "Total", ...totals },
      },
      { name: "Expenses by category", columns: [{ key: "category", label: "Category", type: "text" }, { key: "count", label: "Entries", type: "number" }, { key: "amount", label: "Amount", type: "money" }], rows: expensesByCategory, totals: { category: "Total", count: expensesByCategory.reduce((s, x) => s + x.count, 0), amount: totals.expenses } },
    ],
  };
};
