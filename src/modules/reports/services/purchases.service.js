import { Op, QueryTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import AppError from "../../../core/AppError.js";
import { isPlatform } from "../../authentication/index.js";
import { Shop } from "../../shops/index.js";
import { Expense } from "../models/index.js";
import { reportScope, shopFilter, periodSql, periodKeys, money } from "./scope.js";

// Kharid (aaya maal = purchase receipts, supplier ko diya paisa = purchase payments, baaki dena = POs)
// + shop ke kharche (expenses) ka register aur report.

const query = (sql, replacements) => sequelize.query(sql, { replacements, type: QueryTypes.SELECT });

export const purchaseReport = async (actor, f) => {
  const scope = await reportScope(actor, f.shopId);
  const r = { from: f.from, to: f.to, shopId: scope.shopId };
  const [received, paid, suppliers, methods, [payable]] = await Promise.all([
    // Aaya maal: GST samet keemat (receipt.value) + GST ke bina (line ke anupaat se)
    query(
      `SELECT ${periodSql("pr.received_date", f.groupBy)} AS period, COUNT(DISTINCT pr.id)::int AS receipts, SUM(x.taxable) AS taxable, SUM(pr.value) AS value
       FROM purchase_receipts pr
       JOIN LATERAL (SELECT SUM(ri.quantity * poi.taxable_amount / NULLIF(poi.quantity, 0)) AS taxable
                     FROM purchase_receipt_items ri JOIN purchase_order_items poi ON poi.id = ri.purchase_order_item_id WHERE ri.receipt_id = pr.id) x ON TRUE
       WHERE pr.received_date BETWEEN :from AND :to${shopFilter(scope, "pr.shop_id")}
       GROUP BY 1`,
      r
    ),
    query(`SELECT ${periodSql("pp.payment_date", f.groupBy)} AS period, SUM(pp.amount) AS paid FROM purchase_payments pp WHERE pp.payment_date BETWEEN :from AND :to${shopFilter(scope, "pp.shop_id")} GROUP BY 1`, r),
    query(
      `SELECT s.id, s.name, COUNT(DISTINCT pr.id)::int AS receipts, COALESCE(SUM(pr.value), 0) AS value
       FROM purchase_receipts pr JOIN purchase_orders po ON po.id = pr.purchase_order_id JOIN suppliers s ON s.id = po.supplier_id
       WHERE pr.received_date BETWEEN :from AND :to${shopFilter(scope, "pr.shop_id")}
       GROUP BY s.id, s.name ORDER BY value DESC`,
      r
    ),
    query(`SELECT pp.method, COUNT(*)::int AS count, SUM(pp.amount) AS amount FROM purchase_payments pp WHERE pp.payment_date BETWEEN :from AND :to${shopFilter(scope, "pp.shop_id")} GROUP BY 1 ORDER BY 3 DESC`, r),
    // Aaj tak supplier ka baaki (aaya maal - diya paisa), cancel nahi
    query(`SELECT COALESCE(SUM(GREATEST(po.received_value - po.returned_value - po.amount_paid, 0)), 0) AS payable FROM purchase_orders po WHERE po.status <> 'CANCELLED'${shopFilter(scope, "po.shop_id")}`, r),
  ]);
  const byR = new Map(received.map((x) => [x.period, x]));
  const byP = new Map(paid.map((x) => [x.period, x]));
  const rows = periodKeys(f.from, f.to, f.groupBy).map((period) => ({
    period,
    receipts: byR.get(period)?.receipts || 0,
    taxable: money(byR.get(period)?.taxable),
    value: money(byR.get(period)?.value),
    paid: money(byP.get(period)?.paid),
  }));
  const totals = {
    receipts: rows.reduce((s, x) => s + x.receipts, 0),
    taxable: money(rows.reduce((s, x) => s + x.taxable, 0)),
    value: money(rows.reduce((s, x) => s + x.value, 0)),
    paid: money(rows.reduce((s, x) => s + x.paid, 0)),
    payable: money(payable.payable),
  };
  const supplierRows = suppliers.map((s) => ({ supplierId: s.id, name: s.name, receipts: s.receipts, value: money(s.value) }));
  const methodRows = methods.map((m) => ({ method: m.method, count: m.count, amount: money(m.amount) }));
  return {
    meta: { from: f.from, to: f.to, shopId: scope.shopId, shopName: scope.shopName, platform: scope.platform, groupBy: f.groupBy },
    totals,
    rows,
    suppliers: supplierRows,
    methods: methodRows,
    tables: [
      { name: "Purchases", columns: [{ key: "period", label: "Period", type: "text" }, { key: "receipts", label: "Goods received", type: "number" }, { key: "taxable", label: "Value ex-GST", type: "money" }, { key: "value", label: "Value incl. GST", type: "money" }, { key: "paid", label: "Paid to suppliers", type: "money" }], rows, totals: { period: "Total", ...totals } },
      { name: "By supplier", columns: [{ key: "name", label: "Supplier", type: "text" }, { key: "receipts", label: "Goods received", type: "number" }, { key: "value", label: "Value incl. GST", type: "money" }], rows: supplierRows, totals: { name: "Total", receipts: totals.receipts, value: totals.value } },
      { name: "Supplier payments", columns: [{ key: "method", label: "Method", type: "text" }, { key: "count", label: "Payments", type: "number" }, { key: "amount", label: "Amount", type: "money" }], rows: methodRows, totals: { method: "Total", count: methodRows.reduce((s, x) => s + x.count, 0), amount: totals.paid } },
    ],
  };
};

export const expenseReport = async (actor, f) => {
  const scope = await reportScope(actor, f.shopId);
  const r = { from: f.from, to: f.to, shopId: scope.shopId };
  const where = `e.deleted_at IS NULL AND e.expense_date BETWEEN :from AND :to${shopFilter(scope, "e.shop_id")}`;
  const [periods, cats, methods] = await Promise.all([
    query(`SELECT ${periodSql("e.expense_date", f.groupBy)} AS period, COUNT(*)::int AS count, SUM(e.amount) AS amount FROM expenses e WHERE ${where} GROUP BY 1`, r),
    query(`SELECT e.category, COUNT(*)::int AS count, SUM(e.amount) AS amount FROM expenses e WHERE ${where} GROUP BY 1 ORDER BY 3 DESC`, r),
    query(`SELECT e.method, COUNT(*)::int AS count, SUM(e.amount) AS amount FROM expenses e WHERE ${where} GROUP BY 1 ORDER BY 3 DESC`, r),
  ]);
  const byP = new Map(periods.map((x) => [x.period, x]));
  const rows = periodKeys(f.from, f.to, f.groupBy).map((period) => ({ period, count: byP.get(period)?.count || 0, amount: money(byP.get(period)?.amount) }));
  const totals = { count: rows.reduce((s, x) => s + x.count, 0), amount: money(rows.reduce((s, x) => s + x.amount, 0)) };
  const categories = cats.map((c) => ({ category: c.category, count: c.count, amount: money(c.amount) }));
  return {
    meta: { from: f.from, to: f.to, shopId: scope.shopId, shopName: scope.shopName, platform: scope.platform, groupBy: f.groupBy },
    totals,
    rows,
    categories,
    methods: methods.map((m) => ({ method: m.method, count: m.count, amount: money(m.amount) })),
    tables: [
      { name: "Expenses", columns: [{ key: "period", label: "Period", type: "text" }, { key: "count", label: "Entries", type: "number" }, { key: "amount", label: "Amount", type: "money" }], rows, totals: { period: "Total", ...totals } },
      { name: "By category", columns: [{ key: "category", label: "Category", type: "text" }, { key: "count", label: "Entries", type: "number" }, { key: "amount", label: "Amount", type: "money" }], rows: categories, totals: { category: "Total", ...totals } },
    ],
  };
};

// ---------- kharche ka register (CRUD) ----------
const canManage = (actor) => isPlatform(actor) || (actor.role.scope === "shop" && actor.permissions.includes("expense.manage"));
const assertManager = (actor) => {
  if (!canManage(actor)) throw new AppError("You do not have permission to do this", 403, { code: "PERMISSION_DENIED" });
};
const notFound = () => new AppError("Expense not found", 404, { code: "EXPENSE_NOT_FOUND" });

const serialize = (e) => ({
  id: e.id,
  shopId: e.shopId,
  shop: e.shop ? { id: e.shop.id, name: e.shop.name } : null,
  expenseDate: e.expenseDate,
  category: e.category,
  amount: money(e.amount),
  method: e.method,
  description: e.description,
  reference: e.reference,
  note: e.note,
  createdBy: e.creator ? { id: e.creator.id, name: e.creator.name } : null,
  createdAt: e.createdAt,
  updatedAt: e.updatedAt,
});
const include = [
  { model: Shop, as: "shop", attributes: ["id", "name"] },
  { association: "creator", attributes: ["id", "name"] },
];

export const listExpenses = async (actor, { shopId, category, from, to, search, page = 1, limit = 20 }) => {
  assertManager(actor);
  const scope = await reportScope(actor, shopId);
  const where = { ...(scope.shopId ? { shopId: scope.shopId } : {}) };
  if (category) where.category = category;
  if (from || to) where.expenseDate = { ...(from ? { [Op.gte]: from } : {}), ...(to ? { [Op.lte]: to } : {}) };
  if (search) where[Op.or] = [{ description: { [Op.iLike]: `%${search.replace(/[%_\\]/g, "\\$&")}%` } }, { reference: { [Op.iLike]: `%${search.replace(/[%_\\]/g, "\\$&")}%` } }];
  const [{ rows, count }, total] = await Promise.all([
    Expense.findAndCountAll({ where, include, order: [["expenseDate", "DESC"], ["id", "DESC"]], limit, offset: (page - 1) * limit }),
    Expense.sum("amount", { where }),
  ]);
  return { expenses: rows.map(serialize), total: money(total), pagination: { page, limit, total: count, pages: Math.max(1, Math.ceil(count / limit)) } };
};

/** Shop admin apni shop mein; super admin ko shop chunni hogi */
export const createExpense = async (actor, { shopId, ...data }) => {
  assertManager(actor);
  const scope = await reportScope(actor, shopId);
  if (!scope.shopId) throw Object.assign(new AppError("Please choose a shop", 400, { code: "SHOP_REQUIRED" }), { details: { shopId: "SHOP_REQUIRED" } });
  const e = await Expense.create({ ...data, shopId: scope.shopId, createdBy: actor.id });
  return serialize(await Expense.findByPk(e.id, { include }));
};

const findOwn = async (actor, id) => {
  assertManager(actor);
  const e = await Expense.findOne({ where: { id, ...(isPlatform(actor) ? {} : { shopId: actor.shopId }) } });
  if (!e) throw notFound();
  return e;
};

export const updateExpense = async (actor, id, changes) => {
  const e = await findOwn(actor, id);
  await e.update({ ...changes, updatedBy: actor.id });
  return serialize(await Expense.findByPk(id, { include }));
};

export const deleteExpense = async (actor, id) => {
  const e = await findOwn(actor, id);
  await e.destroy(); // soft delete
  return { deleted: true };
};
