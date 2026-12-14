import AppError from "../../../core/AppError.js";
import { isPlatform } from "../../authentication/index.js";
import { Shop } from "../../shops/index.js";
import { addDays } from "../../khata/services/khataMath.js";
import { todayInIndia } from "../../invoices/services/invoiceMath.js";
import { TZ } from "../config/report.options.js";

// Kaun kya dekhe + tareekh / samay ke common SQL tukde (har report yahi use karti hai).

/**
 * Super admin: sab shops (ya ek chuni). Shop admin: sirf apni - doosri shop maange to 403.
 * -> { shopId: number | null, platform: bool, shopName }
 */
export const reportScope = async (actor, shopId) => {
  if (isPlatform(actor)) {
    if (!shopId) return { shopId: null, platform: true, shopName: null };
    const shop = await Shop.findByPk(shopId, { attributes: ["id", "name"] });
    if (!shop) throw new AppError("Shop not found", 404, { code: "SHOP_NOT_FOUND" });
    return { shopId: shop.id, platform: true, shopName: shop.name };
  }
  if (actor.role.scope !== "shop" || !actor.shopId) throw new AppError("You do not have permission to do this", 403, { code: "PERMISSION_DENIED" });
  if (shopId && Number(shopId) !== Number(actor.shopId)) throw new AppError("You can see reports of your own shop only", 403, { code: "REPORT_SHOP_FORBIDDEN" });
  const shop = await Shop.findByPk(actor.shopId, { attributes: ["id", "name"] });
  return { shopId: Number(actor.shopId), platform: false, shopName: shop?.name || null };
};

/** "col = :shopId" ya kuch nahi (platform, sab shops) */
export const shopFilter = (scope, column) => (scope.shopId ? ` AND ${column} = :shopId` : "");

/** timestamptz column -> IST ki tareekh */
export const istDate = (column) => `(${column} AT TIME ZONE '${TZ}')::date`;
/** timestamptz column [from, to] (IST din) mein */
export const istRange = (column) => `${column} >= (CAST(:from AS date)::timestamp AT TIME ZONE '${TZ}') AND ${column} < ((CAST(:to AS date) + 1)::timestamp AT TIME ZONE '${TZ}')`;

/** date (IST) -> period key: 2026-12-14 | 2026-12-14 (hafte ka somvaar) | 2026-12 | 2026 */
export const periodSql = (dateSql, groupBy) =>
  ({
    day: `to_char(${dateSql}, 'YYYY-MM-DD')`,
    week: `to_char(date_trunc('week', ${dateSql})::date, 'YYYY-MM-DD')`,
    month: `to_char(${dateSql}, 'YYYY-MM')`,
    year: `to_char(${dateSql}, 'YYYY')`,
  })[groupBy];

/** JS mein wahi key (khaali periods bharne ke liye) */
const keyOf = (iso, groupBy) => {
  if (groupBy === "month") return iso.slice(0, 7);
  if (groupBy === "year") return iso.slice(0, 4);
  if (groupBy === "week") {
    const d = new Date(`${iso}T00:00:00Z`);
    const back = (d.getUTCDay() + 6) % 7; // somvaar tak
    return addDays(iso, -back);
  }
  return iso;
};

/** from..to ke saare period keys (kram se) - chart mein beech ke khaali din / mahine bhi */
export const periodKeys = (from, to, groupBy) => {
  const keys = [];
  const seen = new Set();
  const step = groupBy === "day" || groupBy === "week" ? 1 : 28;
  for (let d = from; d <= to; d = addDays(d, step)) {
    const k = keyOf(d, groupBy);
    if (!seen.has(k)) {
      seen.add(k);
      keys.push(k);
    }
  }
  const last = keyOf(to, groupBy);
  if (!seen.has(last)) keys.push(last);
  return keys;
};

export { todayInIndia, addDays };

export const money = (v) => Math.round(Number(v || 0) * 100) / 100;
export const qty = (v) => Math.round(Number(v || 0) * 1000) / 1000;
export const pct = (part, whole) => (Number(whole) ? Math.round((Number(part) / Number(whole)) * 1000) / 10 : null);
