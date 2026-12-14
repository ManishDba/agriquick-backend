import { QueryTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import { Shop } from "../../shops/index.js";
import { listStock, stockSummary } from "../../inventory/index.js";
import { COST_CTE } from "./sales.service.js";
import { reportScope, shopFilter, todayInIndia, money, qty } from "./scope.js";

// Stock + kam stock: ginti aur list inventory module se (low / out ka niyam wahi), yahan sirf
// stock ki keemat (haath mein maatra x asli kharid ka weighted average daam) jodte hain.

const stockValues = (shopId) =>
  sequelize.query(
    `WITH ${COST_CTE}
     SELECT s.shop_id AS "shopId", COALESCE(SUM(s.quantity * c.unit_cost), 0) AS value,
            COUNT(*) FILTER (WHERE c.unit_cost IS NULL)::int AS "uncostedPacks", COALESCE(SUM(s.quantity), 0) AS quantity
     FROM stock_items s LEFT JOIN cost c ON c.shop_id = s.shop_id AND c.variant_id = s.variant_id
     WHERE s.quantity > 0${shopFilter({ shopId }, "s.shop_id")}
     GROUP BY s.shop_id`,
    { replacements: { to: todayInIndia(), shopId }, type: QueryTypes.SELECT }
  );

const SUMMARY_COLUMNS = [
  { key: "total", label: "Packs", type: "number" },
  { key: "lowStock", label: "Low stock", type: "number" },
  { key: "outOfStock", label: "Out of stock", type: "number" },
  { key: "value", label: "Stock value (cost)", type: "money" },
];

export const stockReport = async (actor, f) => {
  const scope = await reportScope(actor, f.shopId);
  const meta = { shopId: scope.shopId, shopName: scope.shopName, platform: scope.platform, asOf: todayInIndia() };

  // Sab shops (super admin): har shop ki ginti + keemat
  if (!scope.shopId) {
    const shops = await Shop.findAll({ where: { status: "active" }, attributes: ["id", "name"], order: [["name", "ASC"]] });
    const values = new Map((await stockValues(null)).map((v) => [v.shopId, v]));
    const rows = [];
    for (const s of shops) {
      const sum = await stockSummary(actor, { shopId: s.id });
      const v = values.get(s.id);
      rows.push({ shopId: s.id, name: s.name, total: sum.total, lowStock: sum.lowStock, outOfStock: sum.outOfStock, value: money(v?.value), uncostedPacks: v?.uncostedPacks || 0 });
    }
    const totals = { total: rows.reduce((a, r) => a + r.total, 0), lowStock: rows.reduce((a, r) => a + r.lowStock, 0), outOfStock: rows.reduce((a, r) => a + r.outOfStock, 0), value: money(rows.reduce((a, r) => a + r.value, 0)) };
    return { meta, totals, shops: rows, items: [], tables: [{ name: "Stock by shop", columns: [{ key: "name", label: "Shop", type: "text" }, ...SUMMARY_COLUMNS], rows, totals: { name: "Total", ...totals } }] };
  }

  const [sum, [v], low, out] = await Promise.all([
    stockSummary(actor, { shopId: scope.shopId }),
    stockValues(scope.shopId),
    listStock(actor, { shopId: scope.shopId, stockStatus: "low", sort: "available_asc", page: 1, limit: 200 }),
    listStock(actor, { shopId: scope.shopId, stockStatus: "out", sort: "name_asc", page: 1, limit: 200 }),
  ]);
  const flat = (status) => (i) => ({ status, variantId: i.variantId, product: i.product.name, pack: i.variant.name, sku: i.variant.sku, available: i.available, reserved: i.reserved, minLevel: i.minLevel });
  const items = [...out.items.map(flat("out")), ...low.items.map(flat("low"))];
  const totals = { total: sum.total, lowStock: sum.lowStock, outOfStock: sum.outOfStock, withReserved: sum.withReserved, value: money(v?.value), uncostedPacks: v?.uncostedPacks || 0, quantity: qty(v?.quantity) };
  return {
    meta,
    totals,
    items,
    tables: [
      { name: "Stock summary", columns: SUMMARY_COLUMNS, rows: [totals] },
      {
        name: "Low and out of stock",
        columns: [
          { key: "product", label: "Product", type: "text" },
          { key: "pack", label: "Pack", type: "text" },
          { key: "sku", label: "SKU", type: "text" },
          { key: "statusLabel", label: "Status", type: "text" },
          { key: "available", label: "Available", type: "number" },
          { key: "reserved", label: "Reserved", type: "number" },
          { key: "minLevel", label: "Min level", type: "number" },
        ],
        rows: items.map((i) => ({ ...i, statusLabel: i.status === "out" ? "Out of stock" : "Low" })),
      },
    ],
  };
};
