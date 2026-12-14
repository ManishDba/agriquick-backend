import { QueryTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import { reportScope, shopFilter, istRange, istDate, periodSql, periodKeys, pct } from "./scope.js";

// Delivery partners ka kaam: assignments (assign ki tareekh range mein) - maana / mana, pahunchaya / fail,
// success %, samay (assign -> pahuncha, nikla -> pahuncha), fail ki wajah. Data: order_assignments (delivery module).

const query = (sql, replacements) => sequelize.query(sql, { replacements, type: QueryTypes.SELECT });
const minutes = (v) => (v === null || v === undefined ? null : Math.round(Number(v)));

export const deliveryReport = async (actor, f) => {
  const scope = await reportScope(actor, f.shopId);
  const r = { from: f.from, to: f.to, shopId: scope.shopId, partnerId: f.partnerId || null };
  const where = `${istRange("a.assigned_at")}${shopFilter(scope, "a.shop_id")}${f.partnerId ? " AND a.partner_id = :partnerId" : ""}`;
  const agg = `COUNT(*)::int AS assigned,
       COUNT(*) FILTER (WHERE a.responded_at IS NOT NULL AND a.status <> 'REJECTED')::int AS accepted,
       COUNT(*) FILTER (WHERE a.status = 'REJECTED')::int AS rejected,
       COUNT(*) FILTER (WHERE a.status = 'CANCELLED')::int AS cancelled,
       COUNT(*) FILTER (WHERE a.delivery_status = 'DELIVERED')::int AS delivered,
       COUNT(*) FILTER (WHERE a.delivery_status = 'FAILED')::int AS failed,
       AVG(EXTRACT(EPOCH FROM (a.completed_at - a.assigned_at)) / 60) FILTER (WHERE a.delivery_status = 'DELIVERED' AND a.completed_at IS NOT NULL) AS "avgTotalMin",
       AVG(EXTRACT(EPOCH FROM (a.completed_at - a.picked_up_at)) / 60) FILTER (WHERE a.delivery_status = 'DELIVERED' AND a.completed_at IS NOT NULL AND a.picked_up_at IS NOT NULL) AS "avgRideMin",
       AVG(EXTRACT(EPOCH FROM (a.responded_at - a.assigned_at)) / 60) FILTER (WHERE a.responded_at IS NOT NULL) AS "avgResponseMin"`;
  const [partners, [all], reasons, trend] = await Promise.all([
    query(`SELECT a.partner_id AS "partnerId", u.name, u.phone, ${agg} FROM order_assignments a JOIN users u ON u.id = a.partner_id WHERE ${where} GROUP BY a.partner_id, u.name, u.phone ORDER BY COUNT(*) FILTER (WHERE a.delivery_status = 'DELIVERED') DESC`, r),
    query(`SELECT ${agg} FROM order_assignments a WHERE ${where}`, r),
    query(`SELECT a.failure_reason AS reason, COUNT(*)::int AS count FROM order_assignments a WHERE ${where} AND a.delivery_status = 'FAILED' GROUP BY 1 ORDER BY 2 DESC`, r),
    query(
      `SELECT ${periodSql(istDate("a.assigned_at"), f.groupBy)} AS period, COUNT(*) FILTER (WHERE a.delivery_status = 'DELIVERED')::int AS delivered, COUNT(*) FILTER (WHERE a.delivery_status = 'FAILED')::int AS failed
       FROM order_assignments a WHERE ${where} GROUP BY 1`,
      r
    ),
  ]);
  const shape = (x) => ({
    assigned: x.assigned,
    accepted: x.accepted,
    rejected: x.rejected,
    cancelled: x.cancelled,
    delivered: x.delivered,
    failed: x.failed,
    successRate: pct(x.delivered, x.delivered + x.failed),
    acceptanceRate: pct(x.accepted, x.accepted + x.rejected),
    avgTotalMin: minutes(x.avgTotalMin),
    avgRideMin: minutes(x.avgRideMin),
    avgResponseMin: minutes(x.avgResponseMin),
  });
  const rows = partners.map((p) => ({ partnerId: p.partnerId, name: p.name, phone: p.phone, ...shape(p) }));
  const byT = new Map(trend.map((x) => [x.period, x]));
  const series = periodKeys(f.from, f.to, f.groupBy).map((period) => ({ period, delivered: byT.get(period)?.delivered || 0, failed: byT.get(period)?.failed || 0 }));
  const totals = shape(all);
  return {
    meta: { from: f.from, to: f.to, shopId: scope.shopId, shopName: scope.shopName, platform: scope.platform, groupBy: f.groupBy },
    totals,
    rows,
    failureReasons: reasons.map((x) => ({ reason: x.reason || "OTHER", count: x.count })),
    series,
    tables: [
      {
        name: "Delivery partners",
        columns: [
          { key: "name", label: "Partner", type: "text" },
          { key: "assigned", label: "Assigned", type: "number" },
          { key: "accepted", label: "Accepted", type: "number" },
          { key: "rejected", label: "Rejected", type: "number" },
          { key: "delivered", label: "Delivered", type: "number" },
          { key: "failed", label: "Failed", type: "number" },
          { key: "successRate", label: "Success %", type: "percent" },
          { key: "avgTotalMin", label: "Avg assign to delivered (min)", type: "number" },
          { key: "avgRideMin", label: "Avg pickup to delivered (min)", type: "number" },
        ],
        rows,
        totals: { name: "Total", ...totals },
      },
      { name: "Failure reasons", columns: [{ key: "reason", label: "Reason", type: "text" }, { key: "count", label: "Deliveries", type: "number" }], rows: reasons.map((x) => ({ reason: x.reason || "OTHER", count: x.count })) },
    ],
  };
};
