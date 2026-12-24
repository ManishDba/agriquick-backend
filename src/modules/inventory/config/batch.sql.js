// Batch ke SQL tukde: "aaj" hamesha India ke samay se (server UTC mein chalta hai).
export const TODAY_SQL = "(NOW() AT TIME ZONE 'Asia/Kolkata')::date";

/** Ek stock_items row ka expired maal (bikta nahi). alias = stock_items ka naam query mein */
export const expiredQtySql = (alias) =>
  `COALESCE((SELECT SUM(xb.quantity) FROM stock_batches xb WHERE xb.stock_item_id = ${alias}.id AND xb.quantity > 0 AND xb.expiry_date < ${TODAY_SQL}), 0)`;
