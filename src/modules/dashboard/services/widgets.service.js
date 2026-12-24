import sequelize from "../../../config/db.js";
import AppError from "../../../core/AppError.js";
import { customerSees, isFeatureEnabled, isFeatureEnabledFor } from "../../../config/features.js";
import { isPlatform } from "../../authentication/index.js";
import { User, Role } from "../../authentication/models/index.js";
import { Shop } from "../../shops/index.js";
import { listOrders } from "../../orders/index.js";
import { getDues } from "../../collections/services/dues.service.js";
import { getWishlist } from "../../cart/services/wishlist.service.js";
import { myProfile, myAssignments } from "../../delivery/services/assignment.service.js";
import { partnerOrders } from "../../delivery/services/partner.service.js";
import { salesReport, shopSalesReport, profitLossReport, productSalesReport } from "../../reports/services/sales.service.js";
import { paymentReport } from "../../reports/services/payments.service.js";
import { udharReport, customerReport } from "../../reports/services/customers.service.js";
import { stockReport } from "../../reports/services/stock.service.js";
import { deliveryReport } from "../../reports/services/delivery.service.js";
import { todayInIndia } from "../../invoices/services/invoiceMath.js";
import { WIDGETS } from "../config/widgets.js";
import { listComplaints } from "../../complaints/index.js";
import { listAudit } from "../../audit/services/audit.service.js";

// Har widget ka data MAUJOODA services se (reports, orders, collections, cart, delivery) - koi naya hisaab nahi.
// Ek request mein ek hi cheez do widgets maangein to ek baar (ctx.once). Sirf dikhne wale widgets chalte hain.

/** User ka dashboard: super admin -> admin, customer -> customer, partner -> delivery, baaki shop */
export const dashboardKind = (actor) => {
  if (isPlatform(actor)) return "admin";
  if (actor.role.scope === "self") return "customer";
  if (actor.role.key === "DELIVERY_PARTNER" || (actor.permissions.includes("delivery.update") && !actor.permissions.includes("order.manage"))) return "delivery";
  return "shop";
};

/** Is user ko kaunse widgets mil sakte hain (feature chalu + permission) */
export const availableWidgets = (actor) => {
  const kind = dashboardKind(actor);
  return { kind, widgets: WIDGETS[kind].filter((w) => (!w.feature || isFeatureEnabledFor(actor, w.feature)) && (!w.customerKey || customerSees(w.customerKey, actor.shopId)) && (!w.permission || isPlatform(actor) || actor.permissions.includes(w.permission))) };
};

const TERMINAL = ["DELIVERED", "CANCELLED"];
const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k]]));
const orderCard = (o) => pick(o, ["id", "orderNumber", "status", "fulfillment", "paymentStatus", "grandTotal", "amountPaid", "itemCount", "createdAt", "contactName", "shop"]);
const trend = (r) => ({ groupBy: r.meta.groupBy, totals: r.totals, rows: r.rows.map((x) => ({ period: x.period, net: x.net, orders: x.orders })) });

// ---------- loaders: (ctx) => data ----------
const LOADERS = {
  admin: {
    kpis: async (ctx) => {
      const [shops, users, sales] = await Promise.all([
        Shop.findAll({ attributes: ["status", [sequelize.fn("COUNT", sequelize.col("id")), "n"]], group: ["status"], raw: true }),
        ctx.once("userCounts", () => userCounts()),
        isFeatureEnabled("reports") ? ctx.once("sales", () => salesReport(ctx.actor, ctx.f)) : null,
      ]);
      const shopTotal = shops.reduce((s, r) => s + Number(r.n), 0);
      return {
        shops: { total: shopTotal, active: Number(shops.find((r) => r.status === "active")?.n || 0) },
        users: { total: users.total, customers: users.byRole.CUSTOMER || 0, partners: users.byRole.DELIVERY_PARTNER || 0 },
        sales: sales ? { net: sales.totals.net, orders: sales.totals.orders, avgOrder: sales.totals.avgOrder } : null,
      };
    },
    salesTrend: async (ctx) => trend(await ctx.once("sales", () => salesReport(ctx.actor, ctx.f))),
    shopsStatus: async () => {
      const rows = await Shop.findAll({ attributes: ["status", [sequelize.fn("COUNT", sequelize.col("id")), "n"]], group: ["status"], raw: true });
      const by = Object.fromEntries(rows.map((r) => [r.status, Number(r.n)]));
      return { active: by.active || 0, inactive: by.inactive || 0, suspended: by.suspended || 0 };
    },
    complaints: async (ctx) => {
      const r = await listComplaints(ctx.actor, { open: true, shopId: ctx.f.shopId, page: 1, limit: 5 });
      return { counts: r.counts, latest: r.complaints.map((c) => ({ id: c.id, number: c.number, subject: c.subject, status: c.status, priority: c.priority, shop: c.shop })) };
    },
    activity: async (ctx) => ({ logs: (await listAudit(ctx.actor, { shopId: ctx.f.shopId, page: 1, limit: 6 })).logs }),
    orderStatus: async (ctx) => ({ counts: (await ctx.once("ordersInRange", () => listOrders(ctx.actor, { from: ctx.f.from, to: ctx.f.to, shopId: ctx.f.shopId, limit: 1 }))).counts }),
    topShops: async (ctx) => {
      const r = await shopSalesReport(ctx.actor, ctx.f);
      return { totals: r.totals, rows: r.rows.slice(0, 8) };
    },
    profit: async (ctx) => ({ totals: (await ctx.once("profit", () => profitLossReport(ctx.actor, ctx.f))).totals }),
    paymentMethods: async (ctx) => {
      const r = await ctx.once("payments", () => paymentReport(ctx.actor, ctx.f));
      return { totals: r.totals, methods: r.methods };
    },
    users: async (ctx) => ctx.once("userCounts", () => userCounts()),
    delivery: async (ctx) => {
      const r = await deliveryReport(ctx.actor, ctx.f);
      return { totals: r.totals, failureReasons: r.failureReasons };
    },
    stock: async (ctx) => {
      const r = await stockReport(ctx.actor, { shopId: ctx.f.shopId });
      return { totals: r.totals, shops: r.shops || null, items: (r.items || []).slice(0, 8) };
    },
    recentOrders: async (ctx) => ({ orders: (await listOrders(ctx.actor, { shopId: ctx.f.shopId, limit: 8 })).orders.map(orderCard) }),
  },

  shop: {
    today: async (ctx) => {
      const today = todayInIndia();
      const day = { ...ctx.f, from: today, to: today, groupBy: "day" };
      const [sales, payments, open] = await Promise.all([
        ctx.can("report.view") ? salesReport(ctx.actor, day) : null,
        ctx.can("report.view") ? paymentReport(ctx.actor, day) : null,
        ctx.once("ordersAll", () => listOrders(ctx.actor, { limit: 8 })),
      ]);
      return {
        date: today,
        sales: sales ? { net: sales.totals.net, orders: sales.totals.orders, avgOrder: sales.totals.avgOrder } : null,
        collected: payments ? payments.totals.net : null,
        toConfirm: open.counts.PENDING || 0,
        toPack: (open.counts.CONFIRMED || 0) + (open.counts.PROCESSING || 0),
        ready: open.counts.READY || 0,
        outForDelivery: open.counts.OUT_FOR_DELIVERY || 0,
      };
    },
    kpis: async (ctx) => {
      const [sales, profit, payments] = await Promise.all([ctx.once("sales", () => salesReport(ctx.actor, ctx.f)), ctx.once("profit", () => profitLossReport(ctx.actor, ctx.f)), ctx.once("payments", () => paymentReport(ctx.actor, ctx.f))]);
      return {
        netSales: sales.totals.net,
        orders: sales.totals.orders,
        avgOrder: sales.totals.avgOrder,
        grossProfit: profit.totals.grossProfit,
        netProfit: profit.totals.netProfit,
        uncostedRevenue: profit.totals.uncostedRevenue,
        collected: payments.totals.net,
        pendingDue: payments.totals.pendingDue,
      };
    },
    salesTrend: async (ctx) => trend(await ctx.once("sales", () => salesReport(ctx.actor, ctx.f))),
    orderStatus: async (ctx) => ({ counts: (await ctx.once("ordersInRange", () => listOrders(ctx.actor, { from: ctx.f.from, to: ctx.f.to, limit: 1 }))).counts }),
    stockAlerts: async (ctx) => {
      const r = await stockReport(ctx.actor, {});
      return { totals: r.totals, items: r.items.slice(0, 8) };
    },
    topProducts: async (ctx) => {
      const r = await productSalesReport(ctx.actor, { ...ctx.f, sort: "revenue", limit: 5 });
      return { totals: r.totals, rows: r.rows };
    },
    payments: async (ctx) => {
      const r = await ctx.once("payments", () => paymentReport(ctx.actor, ctx.f));
      return { totals: r.totals, methods: r.methods, pending: r.pending.slice(0, 5) };
    },
    udhar: async (ctx) => {
      const r = await udharReport(ctx.actor, { page: 1, limit: 5 });
      return { totals: r.totals, aging: r.aging, rows: r.rows };
    },
    customers: async (ctx) => {
      const r = await customerReport(ctx.actor, { ...ctx.f, page: 1, limit: 5 });
      return { totals: r.totals, rows: r.rows };
    },
    delivery: async (ctx) => ({ totals: (await deliveryReport(ctx.actor, ctx.f)).totals }),
    recentOrders: async (ctx) => ({ orders: (await ctx.once("ordersAll", () => listOrders(ctx.actor, { limit: 8 }))).orders.map(orderCard) }),
  },

  customer: {
    summary: async (ctx) => {
      const [orders, dues] = await Promise.all([ctx.once("myOrders", () => listOrders(ctx.actor, { limit: 30 })), isFeatureEnabledFor(ctx.actor, "collections") ? ctx.once("dues", () => getDues(ctx.actor, { limit: 5 })) : null]);
      const c = orders.counts;
      return {
        total: Object.values(c).reduce((s, n) => s + n, 0),
        active: Object.entries(c).filter(([s]) => !TERMINAL.includes(s)).reduce((s, [, n]) => s + n, 0),
        delivered: c.DELIVERED || 0,
        due: dues ? money(dues.totals.orders.amount + dues.totals.outstanding.amount) : null,
      };
    },
    activeOrders: async (ctx) => ({ orders: (await ctx.once("myOrders", () => listOrders(ctx.actor, { limit: 30 }))).orders.filter((o) => !TERMINAL.includes(o.status)).slice(0, 5).map(orderCard) }),
    recentOrders: async (ctx) => ({ orders: (await listOrders(ctx.actor, { from: ctx.f.from, to: ctx.f.to, limit: 5 })).orders.map(orderCard) }),
    pendingPayments: async (ctx) => {
      const d = await ctx.once("dues", () => getDues(ctx.actor, { limit: 5 }));
      return { totals: d.totals, orders: d.orders.slice(0, 5), accounts: d.accounts.map((a) => ({ id: a.id, shop: a.shop, balance: { outstanding: a.balance.outstanding, overdue: a.balance.overdue, nextDueDate: a.balance.nextDueDate } })) };
    },
    wishlist: async (ctx) => {
      const shopId = ctx.f.shoppingShopId || ctx.actor.shopId;
      if (!shopId) return { shopId: null, count: 0, products: [] };
      const w = await getWishlist(ctx.actor, { shopId });
      return { shopId: w.shopId, count: w.products.length, products: w.products.slice(0, 6).map((p) => ({ id: p.id, name: p.name, image: p.image, status: p.status, priceRange: p.priceRange })) };
    },
  },

  delivery: {
    availability: async (ctx) => {
      const p = await ctx.once("profile", () => myProfile(ctx.actor));
      return pick(p, ["availability", "verificationStatus", "vehicleType", "vehicleNumber", "status"]);
    },
    performance: async (ctx) => (await ctx.once("profile", () => myProfile(ctx.actor))).performance,
    assignments: async (ctx) => {
      const list = await myAssignments(ctx.actor, {});
      return { count: list.length, waiting: list.filter((a) => a.status === "PENDING").length, assignments: list.slice(0, 10) };
    },
    completed: async (ctx) => {
      const r = await partnerOrders(ctx.actor.id, { group: "delivered", deliveredFrom: ctx.f.from, deliveredTo: ctx.f.to, limit: 10 });
      return { count: r.pagination.total, value: money(r.orders.reduce((s, o) => s + o.grandTotal, 0)), orders: r.orders.map((o) => pick(o, ["id", "orderNumber", "deliveredAt", "grandTotal", "contactName", "shop"])) };
    },
  },
};

const money = (v) => Math.round(Number(v || 0) * 100) / 100;

/** Platform: users ki ginti (kul + role-wise + status) - sirf ginti */
const userCounts = async () => {
  const rows = await User.findAll({ attributes: ["status", [sequelize.col("role.key"), "roleKey"], [sequelize.fn("COUNT", sequelize.col("User.id")), "n"]], include: [{ model: Role, as: "role", attributes: [] }], group: ["status", "role.key"], raw: true });
  const byRole = {};
  const byStatus = {};
  for (const r of rows) {
    byRole[r.roleKey] = (byRole[r.roleKey] || 0) + Number(r.n);
    byStatus[r.status] = (byStatus[r.status] || 0) + Number(r.n);
  }
  return { total: Object.values(byRole).reduce((s, n) => s + n, 0), byRole, byStatus };
};

/** Widgets chalao (parallel); ek ki galti baaki ko nahi rokti */
export const loadWidgets = async (actor, kind, keys, f) => {
  const memo = new Map();
  const ctx = {
    actor,
    f,
    can: (perm) => isPlatform(actor) || actor.permissions.includes(perm),
    once: (name, fn) => {
      if (!memo.has(name)) memo.set(name, fn());
      return memo.get(name);
    },
  };
  const entries = await Promise.all(
    keys.map(async (key) => {
      try {
        return [key, { data: await LOADERS[kind][key](ctx) }];
      } catch (err) {
        if (!(err instanceof AppError)) console.error(`[dashboard] ${kind}.${key} failed:`, err.message);
        return [key, { error: { code: err instanceof AppError ? err.code : "WIDGET_FAILED" } }];
      }
    })
  );
  return Object.fromEntries(entries);
};

