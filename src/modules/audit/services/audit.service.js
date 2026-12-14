import { Op } from "sequelize";
import sequelize from "../../../config/db.js";
import AppError from "../../../core/AppError.js";
import { getContext } from "../../../core/requestContext.js";
import { isFeatureEnabled } from "../../../config/features.js";
import { AuditLog } from "../models/index.js";
import { AUDITED_MODELS, SENSITIVE_KEY, MASKED_KEYS, ALWAYS_IGNORE, LIMITS } from "../config/audit.options.js";

// Audit log likhna: (1) Sequelize ke universal hooks - AUDITED_MODELS ke har create / update / delete apne aap
// (purane + naye value, sirf badle field), (2) seedha recordAudit (login / logout / login fail).
// Kaun / IP / raasta: request context (core/requestContext). Request ke bahar (scripts, background) -> darj nahi.
// Usi transaction mein: kaam wapas (rollback) to log bhi nahi. Password / OTP / token / card: kabhi nahi.

// ---------- values saaf karna ----------
const mask = (v) => {
  const s = String(v);
  return s.length <= 4 ? "****" : `****${s.slice(-4)}`;
};

/** Ek value: lamba text chhota, Date ISO, Buffer nahi */
const plain = (v) => {
  if (v === null || v === undefined) return v ?? null;
  if (v instanceof Date) return v.toISOString();
  if (Buffer.isBuffer(v)) return "[binary]";
  if (typeof v === "string") return v.length > LIMITS.value ? `${v.slice(0, LIMITS.value)}…` : v;
  if (typeof v === "object") {
    const json = JSON.stringify(v);
    return json.length > LIMITS.value * 4 ? "[large value]" : redactDeep(v);
  }
  return v;
};

/** JSON ke andar bhi sensitive keys chhupao */
const redactDeep = (v) => {
  if (Array.isArray(v)) return v.map(redactDeep);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, SENSITIVE_KEY.test(k) ? "[REDACTED]" : redactDeep(x)]));
  return v;
};

/** Record ki values -> log mein jaane layak (sensitive chhupe, reference masked) */
export const sanitize = (values, keys = Object.keys(values || {})) => {
  const out = {};
  for (const k of keys.slice(0, LIMITS.fields)) {
    const v = values[k];
    if (SENSITIVE_KEY.test(k)) out[k] = v === null || v === undefined ? null : "[REDACTED]";
    else if (MASKED_KEYS.includes(k) && v) out[k] = mask(v);
    else out[k] = plain(v);
  }
  return out;
};

// ---------- likhna ----------
const actorFields = (actor) => (actor ? { userId: actor.id, userName: actor.name || actor.email || null, role: actor.role?.key || null } : { userId: null, userName: null, role: null });

/**
 * Ek log row. actor na diya ho to request context ka. Request context hi na ho (script / background) -> kuch nahi
 * (jab tak force na ho).
 */
export const recordAudit = async ({ action, module, entity = null, recordId = null, shopId, summary = null, oldValues = null, newValues = null, changedFields = null, operation = null, actor }, { transaction, force = false } = {}) => {
  const ctx = getContext();
  if ((!ctx && !force) || !isFeatureEnabled("audit")) return null;
  const who = actor !== undefined ? actor : ctx?.actor;
  return AuditLog.create(
    {
      ...actorFields(who),
      shopId: shopId ?? who?.shopId ?? null,
      action,
      operation,
      module,
      entity,
      recordId: recordId === null || recordId === undefined ? null : String(recordId),
      summary: summary ? String(summary).slice(0, 300) : null,
      oldValues,
      newValues,
      changedFields,
      ip: ctx?.ip || null,
      userAgent: ctx?.userAgent || null,
      method: ctx?.method || null,
      path: ctx?.path || null,
      requestId: ctx?.requestId || null,
    },
    { transaction }
  );
};

// ---------- hooks (models) ----------
const pkOf = (instance) => {
  const pk = instance.constructor.primaryKeyAttributes || ["id"];
  return pk.map((k) => instance.get(k)).join(":");
};

const labelOf = (i) => i.orderNumber || i.number || i.poNumber || i.name || i.sku || i.key || i.description || i.title || null;

const describe = (entity, i, op, changed) => {
  const label = labelOf(i) || `#${pkOf(i)}`;
  if (entity === "StockMovement") return `Stock ${i.type} ${Number(i.quantityChange)} (${i.reason}) - variant #${i.variantId}`;
  if (entity === "Payment") return `${i.type === "refund" ? "Refund" : "Payment"} ${i.number || ""} ${i.method} ${Number(i.amount)} ${i.status}`.replace(/\s+/g, " ");
  if (entity === "PurchasePayment") return `Supplier payment ${Number(i.amount)} (${i.method})`;
  if (entity === "PurchaseReceipt") return `Goods received for PO #${i.purchaseOrderId} (value ${Number(i.value)})`;
  if (entity === "KhataEntry") return `Khata ${i.kind} ${i.type} ${Number(i.amount)}`;
  if (op === "update" && changed.includes("status") && i.status !== undefined) return `${entity} ${label}: status ${i.previous("status")} -> ${i.status}`;
  if (op === "update") return `${entity} ${label} updated (${changed.slice(0, 6).join(", ")}${changed.length > 6 ? "…" : ""})`;
  return `${entity} ${label} ${op === "create" ? "created" : "deleted"}`;
};

const shopOf = (entity, i) => (entity === "Shop" ? i.id : i.shopId ?? null);
const actionFor = (cfg, op) => cfg.action || { create: "CREATE", update: "UPDATE", delete: "DELETE" }[op];

const onInstance = (op) => async (instance, options) => {
  const entity = instance.constructor?.name;
  const cfg = AUDITED_MODELS[entity];
  if (!cfg || !getContext()) return;
  const all = Object.keys(instance.constructor.rawAttributes);
  let oldValues = null;
  let newValues = null;
  let changed = null;
  if (op === "create") newValues = sanitize(instance.get({ plain: true }), all.filter((k) => !ALWAYS_IGNORE.includes(k)));
  if (op === "delete") oldValues = sanitize(instance.get({ plain: true }), all.filter((k) => !ALWAYS_IGNORE.includes(k)));
  if (op === "update") {
    changed = (instance.changed() || []).filter((k) => !ALWAYS_IGNORE.includes(k) && all.includes(k));
    changed = changed.filter((k) => JSON.stringify(instance.previous(k) ?? null) !== JSON.stringify(instance.get(k) ?? null));
    if (!changed.length || changed.every((k) => cfg.ignore?.includes(k))) return; // sirf shor wale field
    const prev = Object.fromEntries(changed.map((k) => [k, instance.previous(k)]));
    oldValues = sanitize(prev, changed);
    newValues = sanitize(instance.get({ plain: true }), changed);
  }
  await recordAudit(
    { action: actionFor(cfg, op), operation: op, module: cfg.module, entity, recordId: pkOf(instance), shopId: shopOf(entity, instance), summary: describe(entity, instance, op, changed || []), oldValues, newValues, changedFields: changed },
    { transaction: options?.transaction }
  );
};

/** Model.update / Model.destroy (where se, kai rows): kaunse field / kis shart par */
const onBulk = (op) => async (options) => {
  const entity = options.model?.name;
  const cfg = AUDITED_MODELS[entity];
  if (!cfg || !getContext()) return;
  const fields = op === "bulk_update" ? Object.keys(options.attributes || {}).filter((k) => !ALWAYS_IGNORE.includes(k)) : [];
  if (op === "bulk_update" && (!fields.length || fields.every((k) => cfg.ignore?.includes(k)))) return;
  const where = JSON.parse(JSON.stringify(options.where || {})); // Op symbols hat jaate hain - sirf seedhi shartein
  await recordAudit(
    {
      action: cfg.action || (op === "bulk_update" ? "UPDATE" : "DELETE"),
      operation: op,
      module: cfg.module,
      entity,
      summary: `${entity}: ${op === "bulk_update" ? `updated ${fields.join(", ")}` : "deleted"} where ${JSON.stringify(redactDeep(where)).slice(0, 150)}`,
      newValues: op === "bulk_update" ? sanitize(options.attributes, fields) : null,
      oldValues: { where: redactDeep(where) },
      changedFields: fields.length ? fields : null,
      shopId: typeof where.shopId === "number" ? where.shopId : undefined,
    },
    { transaction: options.transaction }
  );
};

/** bulkCreate (jaise role ko permissions): kitni rows, kis par */
const onBulkCreate = async (instances, options) => {
  const entity = options.model?.name || instances[0]?.constructor?.name;
  const cfg = AUDITED_MODELS[entity];
  if (!cfg || !getContext() || !instances.length) return;
  await recordAudit(
    {
      action: cfg.action || "CREATE",
      operation: "bulk_create",
      module: cfg.module,
      entity,
      summary: `${entity}: ${instances.length} created`,
      newValues: { rows: instances.slice(0, 20).map((i) => sanitize(i.get({ plain: true }), Object.keys(i.get({ plain: true })).filter((k) => !ALWAYS_IGNORE.includes(k)))) },
      shopId: instances[0]?.shopId ?? undefined,
    },
    { transaction: options.transaction }
  );
};

let installed = false;
/** Ek baar (module load par): sab models par universal hooks */
export const installAuditHooks = () => {
  if (installed) return;
  installed = true;
  sequelize.addHook("afterCreate", "audit", onInstance("create"));
  sequelize.addHook("afterUpdate", "audit", onInstance("update"));
  sequelize.addHook("afterDestroy", "audit", onInstance("delete"));
  sequelize.addHook("afterBulkUpdate", "audit", onBulk("bulk_update"));
  sequelize.addHook("afterBulkDestroy", "audit", onBulk("bulk_delete"));
  sequelize.addHook("afterBulkCreate", "audit", onBulkCreate);
};

// ---------- padhna (sirf) ----------
const canView = (actor) => actor.role.scope === "platform" || (actor.role.scope === "shop" && actor.permissions.includes("audit.view"));
const scopeWhere = (actor, shopId) => {
  if (!canView(actor)) throw new AppError("You do not have permission to do this", 403, { code: "PERMISSION_DENIED" });
  if (actor.role.scope === "platform") return shopId ? { shopId } : {};
  if (shopId && Number(shopId) !== Number(actor.shopId)) throw new AppError("You can see logs of your own shop only", 403, { code: "AUDIT_SHOP_FORBIDDEN" });
  return { shopId: actor.shopId };
};

const listWhere = (actor, { shopId, action, module, entity, recordId, userId, search, from, to }) => {
  const where = { ...scopeWhere(actor, shopId) };
  if (action) where.action = action;
  if (module) where.module = module;
  if (entity) where.entity = entity;
  if (recordId) where.recordId = String(recordId);
  if (userId) where.userId = userId;
  if (from || to) where.createdAt = { ...(from ? { [Op.gte]: new Date(`${from}T00:00:00+05:30`) } : {}), ...(to ? { [Op.lt]: new Date(new Date(`${to}T00:00:00+05:30`).getTime() + 86_400_000) } : {}) };
  if (search) {
    const like = { [Op.iLike]: `%${search.replace(/[%_\\]/g, "\\$&")}%` };
    where[Op.or] = [{ summary: like }, { userName: like }, { entity: like }, { recordId: like }, { ip: like }];
  }
  return where;
};

const serializeRow = (l) => ({
  id: Number(l.id),
  createdAt: l.createdAt,
  user: l.userId ? { id: l.userId, name: l.userName, role: l.role } : null,
  shopId: l.shopId,
  action: l.action,
  operation: l.operation,
  module: l.module,
  entity: l.entity,
  recordId: l.recordId,
  summary: l.summary,
  changedFields: l.changedFields,
  ip: l.ip,
});

export const listAudit = async (actor, filters) => {
  const where = listWhere(actor, filters);
  const { page, limit } = filters;
  const { rows, count } = await AuditLog.findAndCountAll({ where, order: [["createdAt", "DESC"], ["id", "DESC"]], limit, offset: (page - 1) * limit });
  return { logs: rows.map(serializeRow), pagination: { page, limit, total: count, pages: Math.max(1, Math.ceil(count / limit)) } };
};

export const getAudit = async (actor, id) => {
  const where = { id, ...scopeWhere(actor) };
  const l = await AuditLog.findOne({ where });
  if (!l) throw new AppError("Log not found", 404, { code: "AUDIT_LOG_NOT_FOUND" });
  return { ...serializeRow(l), oldValues: l.oldValues, newValues: l.newValues, userAgent: l.userAgent, method: l.method, path: l.path, requestId: l.requestId };
};

/** Export ke liye (max LIMITS.exportRows) */
export const auditForExport = async (actor, filters) => {
  const where = listWhere(actor, filters);
  const rows = await AuditLog.findAll({ where, order: [["createdAt", "DESC"], ["id", "DESC"]], limit: LIMITS.exportRows + 1 });
  return { rows: rows.slice(0, LIMITS.exportRows).map(serializeRow), truncated: rows.length > LIMITS.exportRows };
};
