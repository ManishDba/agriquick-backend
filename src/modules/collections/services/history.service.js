import { QueryTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import AppError from "../../../core/AppError.js";
import { isFeatureEnabledFor } from "../../../config/features.js";
import { isPlatform } from "../../authentication/index.js";

// Payment history: order payments / refunds (payments module) + khata wasooli (khata module) EK list mein.
// Sirf padhna (UNION query): koi naya / copy record nahi -> payment ya ledger dohraav nahi.
//   order -> payments table: PAID (SUCCESS payment), REFUNDED (SUCCESS refund), PENDING, FAILED
//   khata -> khata_entries (kind payment): PAID, ya REVERSED (ulti entry ho chuki)
// Kaun: platform sab (?shopId), shop + payment.view apni shop, customer (self) apne.

const money = (v) => Math.round(Number(v || 0) * 100) / 100;
const escapeLike = (text) => text.replace(/[%_\\]/g, "\\$&");

const HISTORY_SQL = `
  SELECT 'order' AS source, p.id, p.number AS ref, p.type AS kind, p.method::text AS method, p.amount,
         CASE WHEN p.status = 'SUCCESS' AND p.type = 'refund' THEN 'REFUNDED'
              WHEN p.status = 'SUCCESS' THEN 'PAID' ELSE p.status::text END AS status,
         p.transaction_id AS "transactionId", p.payment_date AS date, COALESCE(p.completed_at, p.created_at) AS at,
         p.shop_id AS "shopId", p.customer_id AS "customerId", NULL::int AS "accountId",
         o.id AS "orderId", o.order_number AS "orderNumber", o.contact_name AS "partyName", o.contact_phone AS "partyPhone",
         COALESCE(p.failure_reason, p.note) AS note, s.name AS "shopName"
  FROM payments p
  JOIN orders o ON o.id = p.order_id
  JOIN shops s ON s.id = p.shop_id
  UNION ALL
  SELECT 'khata', e.id, 'KH-' || lpad(e.id::text, 5, '0'), 'payment', e.method::text, e.amount,
         CASE WHEN EXISTS (SELECT 1 FROM khata_entries r WHERE r.reversal_of_id = e.id) THEN 'REVERSED' ELSE 'PAID' END,
         e.transaction_id, e.entry_date, e.created_at,
         e.shop_id, a.customer_id, a.id,
         NULL, NULL, a.name, a.phone,
         e.note, s.name
  FROM khata_entries e
  JOIN khata_accounts a ON a.id = e.account_id
  JOIN shops s ON s.id = e.shop_id
  WHERE e.kind = 'payment'`;

/** Actor + filters -> WHERE (history ke columns par) + replacements */
export const historyWhere = (actor, { search, customerId, accountId, method, status, source, from, to, shopId }, { withStatus = true } = {}) => {
  const where = [];
  const replacements = {};
  if (isPlatform(actor)) {
    if (shopId) {
      where.push(`h."shopId" = :shopId`);
      replacements.shopId = shopId;
    }
  } else if (actor.role.scope === "shop" && actor.permissions.includes("payment.view")) {
    where.push(`h."shopId" = :shopId`);
    replacements.shopId = actor.shopId;
  } else if (actor.role.scope === "self") {
    where.push(`h."customerId" = :me`);
    replacements.me = actor.id;
    if (!isFeatureEnabledFor(actor, "khata")) where.push(`h.source <> 'khata'`);
  } else {
    throw new AppError("You do not have permission to do this", 403, { code: "PERMISSION_DENIED" });
  }
  const add = (sql, key, value) => {
    if (value === null || value === undefined || value === "") return;
    where.push(sql);
    replacements[key] = value;
  };
  if (actor.role.scope !== "self") add(`h."customerId" = :customerId`, "customerId", customerId);
  add(`h."accountId" = :accountId`, "accountId", accountId);
  add(`h.method = :method`, "method", method);
  if (withStatus) add(`h.status = :status`, "status", status);
  add(`h.source = :source`, "source", source);
  add(`h.date >= :from`, "from", from);
  add(`h.date <= :to`, "to", to);
  if (search) {
    replacements.search = `%${escapeLike(search)}%`;
    where.push(`(h.ref ILIKE :search OR h."transactionId" ILIKE :search OR h."orderNumber" ILIKE :search OR h."partyName" ILIKE :search OR h."partyPhone" ILIKE :search)`);
  }
  return { whereSql: where.length ? `WHERE ${where.join(" AND ")}` : "", replacements };
};

const serializeRow = (r) => ({
  source: r.source,
  id: r.id,
  ref: r.ref,
  kind: r.kind, // payment | refund
  method: r.method,
  amount: money(r.amount),
  status: r.status,
  transactionId: r.transactionId,
  date: r.date,
  at: r.at,
  shop: { id: r.shopId, name: r.shopName },
  customerId: r.customerId,
  accountId: r.accountId,
  order: r.orderId ? { id: r.orderId, orderNumber: r.orderNumber } : null,
  partyName: r.partyName,
  partyPhone: r.partyPhone,
  note: r.note,
  receipt: r.status === "PAID" || r.status === "REFUNDED", // receipt mil sakti hai
});

/** Jod (status filter ke bina: cards hamesha poore): wasool (udhaar alag), udhaar, refund, fail, pending, ulti */
const summarize = (rows) => {
  const pick = (fn) => rows.filter(fn).reduce((s, r) => ({ amount: money(s.amount + Number(r.amount)), count: s.count + Number(r.count) }), { amount: 0, count: 0 });
  return {
    collected: pick((r) => r.status === "PAID" && r.method !== "UDHAAR"), // asli paisa aaya
    udhaar: pick((r) => r.status === "PAID" && r.method === "UDHAAR"), // order udhaar par
    refunded: pick((r) => r.status === "REFUNDED"),
    failed: pick((r) => r.status === "FAILED"),
    pending: pick((r) => r.status === "PENDING"),
    reversed: pick((r) => r.status === "REVERSED"),
    byMethod: Object.fromEntries(
      [...new Set(rows.map((r) => r.method))].map((m) => [m, pick((r) => r.method === m && r.status === "PAID").amount])
    ),
  };
};

export const listHistory = async (actor, filters) => {
  const { page = 1, limit = 20 } = filters;
  const { whereSql, replacements } = historyWhere(actor, filters);
  const sumWhere = historyWhere(actor, filters, { withStatus: false });
  const [rows, [{ total }], sums] = await Promise.all([
    sequelize.query(`SELECT * FROM (${HISTORY_SQL}) h ${whereSql} ORDER BY h.date DESC, h.at DESC, h.id DESC LIMIT :limit OFFSET :offset`, {
      replacements: { ...replacements, limit, offset: (page - 1) * limit },
      type: QueryTypes.SELECT,
    }),
    sequelize.query(`SELECT COUNT(*)::int AS total FROM (${HISTORY_SQL}) h ${whereSql}`, { replacements, type: QueryTypes.SELECT }),
    sequelize.query(`SELECT h.status, h.method, COUNT(*)::int AS count, SUM(h.amount) AS amount FROM (${HISTORY_SQL}) h ${sumWhere.whereSql} GROUP BY h.status, h.method`, {
      replacements: sumWhere.replacements,
      type: QueryTypes.SELECT,
    }),
  ]);
  return {
    history: rows.map(serializeRow),
    summary: summarize(sums),
    pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) },
  };
};

/** PDF report ke liye: filter ki saari lines (seema ke saath, purane pehle) + jod */
export const historyForReport = async (actor, filters, maxRows) => {
  const { whereSql, replacements } = historyWhere(actor, filters);
  const sumWhere = historyWhere(actor, filters, { withStatus: false });
  const [rows, sums] = await Promise.all([
    sequelize.query(`SELECT * FROM (${HISTORY_SQL}) h ${whereSql} ORDER BY h.date ASC, h.at ASC, h.id ASC LIMIT :max`, {
      replacements: { ...replacements, max: maxRows + 1 },
      type: QueryTypes.SELECT,
    }),
    sequelize.query(`SELECT h.status, h.method, COUNT(*)::int AS count, SUM(h.amount) AS amount FROM (${HISTORY_SQL}) h ${sumWhere.whereSql} GROUP BY h.status, h.method`, {
      replacements: sumWhere.replacements,
      type: QueryTypes.SELECT,
    }),
  ]);
  return { rows: rows.slice(0, maxRows).map(serializeRow), truncated: rows.length > maxRows, summary: summarize(sums) };
};
