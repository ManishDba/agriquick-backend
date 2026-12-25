import { Op } from "sequelize";
import sequelize from "../../../config/db.js";
import AppError from "../../../core/AppError.js";
import { isFeatureEnabledFor } from "../../../config/features.js";
import { isPlatform } from "../../authentication/index.js";
import { Order } from "../../orders/index.js";
import { loadAccountViews } from "../../khata/index.js";
import { todayInIndia } from "../../invoices/services/invoiceMath.js";
import { addDays } from "../../khata/services/khataMath.js";
import { Reminder } from "../models/index.js";

// Baaki paisa: khata ka udhar (aane wala / overdue: khata ka FIFO hisaab, yahan dobara nahi)
// + orders jinka paisa abhi nahi aaya (cancel nahi). Kaun: platform sab, shop apni, customer apna.

const money = (v) => Math.round(Number(v || 0) * 100) / 100;

const scopeFor = (actor, shopId) => {
  if (isPlatform(actor)) return shopId ? { shopId } : {};
  if (actor.role.scope === "shop" && actor.permissions.includes("khata.view")) return { shopId: actor.shopId };
  if (actor.role.scope === "self") return { customerId: actor.id };
  throw new AppError("You do not have permission to do this", 403, { code: "PERMISSION_DENIED" });
};

/** Har khate ka aakhri reminder (dues list mein "kab yaad dilaya") */
const lastReminders = async (accountIds) => {
  if (!accountIds.length) return new Map();
  const rows = await Reminder.findAll({
    where: { accountId: accountIds, id: { [Op.in]: sequelize.literal(`(SELECT MAX(id) FROM reminders GROUP BY account_id)`) } },
    attributes: ["accountId", "channel", "status", "reason", "createdAt"],
  });
  return new Map(rows.map((r) => [r.accountId, { channel: r.channel, status: r.status, reason: r.reason, at: r.createdAt }]));
};

/**
 * filter: overdue | upcoming (withinDays ke andar due, overdue nahi) | all (jinpar kuch baaki)
 */
export const getDues = async (actor, { shopId, filter = "all", withinDays = 7, search, page = 1, limit = 20 }) => {
  const scope = scopeFor(actor, shopId);
  const today = todayInIndia();
  const horizon = addDays(today, withinDays);
  // Grahak ko khata na dikhana ho to yahan bhi nahi (sirf orders ka baaki)
  const views = (actor.role.scope === "self" && !isFeatureEnabledFor(actor, "khata") ? [] : await loadAccountViews(scope)).filter((v) => v.balance.outstanding > 0);

  const isOverdue = (v) => v.balance.overdue > 0;
  const isUpcoming = (v) => !isOverdue(v) && v.balance.nextDueDate && v.balance.nextDueDate <= horizon;
  const q = (search || "").toLowerCase();
  let list = views.filter((v) => (filter === "overdue" ? isOverdue(v) : filter === "upcoming" ? isUpcoming(v) : true));
  if (q) list = list.filter((v) => [v.name, v.phone, v.village].some((x) => x?.toLowerCase().includes(q)));
  list.sort((a, b) => b.balance.overdueDays - a.balance.overdueDays || (a.balance.nextDueDate || "9").localeCompare(b.balance.nextDueDate || "9") || b.balance.outstanding - a.balance.outstanding);

  const pageItems = list.slice((page - 1) * limit, page * limit);
  const reminders = await lastReminders(pageItems.map((v) => v.id));

  // Orders ka baaki (COD / aadha paisa): cancel nahi, poora nahi aaya
  const orderWhere = { ...scope, status: { [Op.ne]: "CANCELLED" }, [Op.and]: [sequelize.literal(`"grand_total" - "return_total" - "amount_paid" > 0.001`)] };
  const orders = await Order.findAll({
    where: orderWhere,
    attributes: ["id", "orderNumber", "contactName", "contactPhone", "grandTotal", "returnTotal", "amountPaid", "paymentMethod", "paymentStatus", "status", "createdAt", "shopId"],
    order: [["createdAt", "ASC"]],
    limit: 50,
  });
  const orderDue = orders.map((o) => ({
    id: o.id,
    orderNumber: o.orderNumber,
    shopId: o.shopId,
    contactName: o.contactName,
    contactPhone: o.contactPhone,
    status: o.status,
    paymentMethod: o.paymentMethod,
    paymentStatus: o.paymentStatus,
    amountDue: money(Number(o.grandTotal) - Number(o.returnTotal) - Number(o.amountPaid)),
    createdAt: o.createdAt,
  }));

  const sum = (arr, fn) => money(arr.reduce((s, v) => s + fn(v), 0));
  const overdueList = views.filter(isOverdue);
  const upcomingList = views.filter(isUpcoming);
  return {
    totals: {
      outstanding: { amount: sum(views, (v) => v.balance.outstanding), count: views.length },
      overdue: { amount: sum(overdueList, (v) => v.balance.overdue), count: overdueList.length },
      upcoming: { amount: sum(upcomingList, (v) => v.balance.outstanding), count: upcomingList.length, withinDays },
      orders: { amount: sum(orderDue, (o) => o.amountDue), count: orderDue.length },
    },
    accounts: pageItems.map((v) => ({
      id: v.id,
      name: v.name,
      phone: v.phone,
      village: v.village,
      shop: v.shop,
      linkedCustomer: Boolean(v.customer),
      status: v.status,
      balance: v.balance,
      lastReminder: reminders.get(v.id) || null,
    })),
    orders: orderDue,
    pagination: { page, limit, total: list.length, pages: Math.max(1, Math.ceil(list.length / limit)) },
  };
};
