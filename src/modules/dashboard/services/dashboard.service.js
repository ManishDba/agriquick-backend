import AppError from "../../../core/AppError.js";
import { DashboardLayout } from "../models/index.js";
import { availableWidgets, loadWidgets } from "./widgets.service.js";

// Dashboard: user ki banawat (kram + dikhe / chhupe + size) + dikhne wale widgets ka data.
// Banawat mein sirf wahi widgets jo is user ko mil sakte (role + permission + feature) - purane / naye apne aap theek.

/** Saved + default milakar: saved kram pehle (jo abhi bhi milte hain), naye widgets aakhir mein (default) */
const merge = (available, saved) => {
  const byKey = new Map(available.map((w) => [w.key, w]));
  const out = [];
  for (const s of saved || []) {
    const w = byKey.get(s.key);
    if (!w || out.some((o) => o.key === s.key)) continue;
    out.push({ key: w.key, visible: s.visible !== false, size: s.size || w.size, defaultSize: w.size, range: Boolean(w.range) });
  }
  for (const w of available) if (!out.some((o) => o.key === w.key)) out.push({ key: w.key, visible: true, size: w.size, defaultSize: w.size, range: Boolean(w.range) });
  return out;
};

export const getLayout = async (actor) => {
  const { kind, widgets } = availableWidgets(actor);
  const row = await DashboardLayout.findByPk(actor.id);
  const saved = row && row.dashboard === kind ? row.widgets : null; // role badla -> default
  return { dashboard: kind, customized: Boolean(saved), widgets: merge(widgets, saved) };
};

export const saveLayout = async (actor, { widgets: wanted }) => {
  const { kind, widgets } = availableWidgets(actor);
  const keys = new Set(widgets.map((w) => w.key));
  const unknown = wanted.find((w) => !keys.has(w.key));
  if (unknown) {
    const err = new AppError("This widget is not available", 400, { code: "WIDGET_NOT_AVAILABLE", params: { key: unknown.key } });
    err.details = { widgets: "WIDGET_NOT_AVAILABLE" };
    throw err;
  }
  await DashboardLayout.upsert({ userId: actor.id, dashboard: kind, widgets: wanted.map((w) => ({ key: w.key, visible: w.visible, size: w.size })) });
  return getLayout(actor);
};

export const resetLayout = async (actor) => {
  await DashboardLayout.destroy({ where: { userId: actor.id } });
  return getLayout(actor);
};

/**
 * Data: ?widgets=a,b (warna banawat ke dikhne wale). Jo widget is user ko nahi milta -> us par error, baaki chalte.
 * Ek hi call mein sab (ek request), har widget alag pakda (ek fail = baaki theek).
 */
export const getDashboard = async (actor, { widgets: only, ...f }) => {
  const layout = await getLayout(actor);
  const allowed = new Set(layout.widgets.map((w) => w.key));
  const keys = only?.length ? only : layout.widgets.filter((w) => w.visible).map((w) => w.key);
  const run = keys.filter((k) => allowed.has(k));
  const data = await loadWidgets(actor, layout.dashboard, run, f);
  for (const k of keys) if (!allowed.has(k)) data[k] = { error: { code: "WIDGET_NOT_AVAILABLE" } };
  return { dashboard: layout.dashboard, meta: { from: f.from, to: f.to, groupBy: f.groupBy, shopId: f.shopId || null }, layout, widgets: data };
};
