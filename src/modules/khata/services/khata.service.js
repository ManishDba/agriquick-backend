import { Op, QueryTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import AppError from "../../../core/AppError.js";
import { KhataAccount, KhataEntry } from "../models/index.js";
import { Shop, resolveActorShop } from "../../shops/index.js";
import { User, Role, isPlatform } from "../../authentication/index.js";
import { Order } from "../../orders/index.js";
import { todayInIndia } from "../../invoices/services/invoiceMath.js";
import { summarize, withRunningBalance, addDays } from "./khataMath.js";
import { defaultCreditDays } from "../config/khata.options.js";

// Kaun kya:
//   platform              -> sab khate (banate waqt shop chunni)
//   shop + khata.manage   -> apni shop ke khate: banana, udhar, payment, adjustment, ulti entry
//   self (CUSTOMER)       -> apne khate (har shop ka) sirf dekhna + statement
// Balance kahin SAVE NAHI: har baar entries se (khataMath.summarize). Entry badalti/mitti nahi.
// Har nayi entry: account row LOCK + unique sourceKey (dobara submit / dobara callback = wahi entry).

const money = (v) => Math.round(Number(v || 0) * 100) / 100;
const notFound = () => new AppError("Khata account not found", 404, { code: "KHATA_NOT_FOUND" });
const escapeLike = (text) => text.replace(/[%_\\]/g, "\\$&");
const fieldError = (status, code, path, params) => {
  const err = new AppError(code, status, { code, params });
  err.details = { [path]: code };
  return err;
};

const isManager = (actor) => isPlatform(actor) || (actor.role.scope === "shop" && actor.permissions.includes("khata.manage"));

const accessWhere = (actor) => {
  if (isPlatform(actor)) return {};
  if (actor.role.scope === "shop" && actor.permissions.includes("khata.view")) return { shopId: actor.shopId };
  if (actor.role.scope === "self") return { customerId: actor.id };
  return null;
};
const manageWhere = (actor) => (isPlatform(actor) ? {} : { shopId: actor.shopId });

const entryAttrs = ["id", "accountId", "entryDate", "type", "kind", "amount", "dueDate"];
const plain = (e) => ({ id: e.id, accountId: e.accountId, entryDate: e.entryDate, type: e.type, kind: e.kind, amount: Number(e.amount), dueDate: e.dueDate });

/** Accounts ki saari entries (balance ke liye) -> Map(accountId -> entries) */
const entriesByAccount = async (accountIds, transaction) => {
  const map = new Map(accountIds.map((id) => [id, []]));
  if (!accountIds.length) return map;
  const rows = await KhataEntry.findAll({ where: { accountId: accountIds }, attributes: entryAttrs, raw: true, transaction });
  for (const r of rows) map.get(r.accountId).push(plain(r));
  return map;
};

const accountView = (a, entries, today) => ({
  id: a.id,
  shop: a.shop ? { id: a.shop.id, name: a.shop.name } : { id: a.shopId },
  customer: a.customer ? { id: a.customer.id, name: a.customer.name } : a.customerId ? { id: a.customerId } : null,
  name: a.name,
  phone: a.phone,
  village: a.village,
  address: a.address,
  creditDays: a.creditDays,
  status: a.status,
  note: a.note,
  createdAt: a.createdAt,
  balance: summarize(entries, today),
  lastEntryDate: entries.reduce((m, e) => (e.entryDate > m ? e.entryDate : m), "") || null,
});

const accountInclude = [
  { model: Shop, as: "shop", attributes: ["id", "name"] },
  { model: User, as: "customer", attributes: ["id", "name"] },
];

const findAccount = async (actor, id, { manage = false, transaction, lock = false } = {}) => {
  const where = manage ? (isManager(actor) ? manageWhere(actor) : null) : accessWhere(actor);
  if (!where) throw notFound();
  const account = await KhataAccount.findOne({ where: { ...where, id }, transaction, lock: lock ? transaction.LOCK.UPDATE : undefined });
  if (!account) throw notFound();
  return account;
};

/**
 * Doosre modules ke liye (dues, reminders): khate + unka hisaab (balance save nahi, entries se).
 *   where: Sequelize where (jaise { shopId, status: "active" })
 */
export const loadAccountViews = async (where) => {
  const today = todayInIndia();
  const accounts = await KhataAccount.findAll({ where, include: accountInclude, order: [["name", "ASC"], ["id", "ASC"]] });
  const entries = await entriesByAccount(accounts.map((a) => a.id));
  return accounts.map((a) => accountView(a, entries.get(a.id), today));
};

export const getAccount = async (actor, id) => {
  const where = accessWhere(actor);
  const account = where && (await KhataAccount.findOne({ where: { ...where, id }, include: accountInclude }));
  if (!account) throw notFound();
  const entries = (await entriesByAccount([account.id])).get(account.id);
  return accountView(account, entries, todayInIndia());
};

// ---------- list + dashboard ----------
const SORTERS = {
  balance_desc: (a, b) => b.balance.balance - a.balance.balance,
  overdue_desc: (a, b) => b.balance.overdue - a.balance.overdue || b.balance.overdueDays - a.balance.overdueDays,
  name_asc: (a, b) => a.name.localeCompare(b.name),
  recent: (a, b) => (b.lastEntryDate || "").localeCompare(a.lastEntryDate || ""),
};

const scopedAccounts = async (actor, { search, village, status, shopId }) => {
  const scope = accessWhere(actor);
  if (!scope) throw new AppError("You do not have permission to do this", 403, { code: "PERMISSION_DENIED" });
  const where = { ...scope };
  if (shopId && isPlatform(actor)) where.shopId = shopId;
  if (status) where.status = status;
  if (village) where.village = { [Op.iLike]: village };
  if (search) {
    const like = { [Op.iLike]: `%${escapeLike(search)}%` };
    where[Op.or] = [{ name: like }, { phone: like }, { village: like }];
  }
  return KhataAccount.findAll({ where, include: accountInclude, order: [["name", "ASC"], ["id", "ASC"]] });
};

/** Khate (balance, due, overdue ke saath): filter / sort hisaab ke baad (balance save nahi hota) */
export const listAccounts = async (actor, { search, village, status, filter, sort = "balance_desc", shopId, page = 1, limit = 20 }) => {
  const today = todayInIndia();
  const accounts = await scopedAccounts(actor, { search, village, status, shopId });
  const entries = await entriesByAccount(accounts.map((a) => a.id));
  let views = accounts.map((a) => accountView(a, entries.get(a.id), today));
  if (filter) views = views.filter((v) => (filter === "due" ? v.balance.outstanding > 0 : v.balance.status === filter));
  views.sort(SORTERS[sort]);
  const villages = [...new Set(accounts.map((a) => a.village).filter(Boolean))].sort();
  return {
    accounts: views.slice((page - 1) * limit, page * limit),
    villages,
    pagination: { page, limit, total: views.length, pages: Math.max(1, Math.ceil(views.length / limit)) },
  };
};

const monthKey = (iso) => iso.slice(0, 7);

/** Dashboard: kul udhar / jama / baaki / overdue, aaj ki wasooli, 6 mahine ka udhar vs wasooli, sabse zyada baaki */
export const getSummary = async (actor, { shopId }) => {
  const today = todayInIndia();
  const accounts = await scopedAccounts(actor, { shopId });
  const entries = await entriesByAccount(accounts.map((a) => a.id));
  const views = accounts.map((a) => accountView(a, entries.get(a.id), today));
  const all = [...entries.values()].flat();
  const sum = (list) => money(list.reduce((s, e) => s + e.amount, 0));

  const months = [];
  for (let i = 5; i >= 0; i -= 1) {
    const d = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() - i);
    months.push(d.toISOString().slice(0, 7));
  }
  const monthly = months.map((m) => ({
    month: m,
    udhar: sum(all.filter((e) => e.kind === "udhar" && e.type === "debit" && monthKey(e.entryDate) === m)),
    collected: sum(all.filter((e) => e.kind === "payment" && monthKey(e.entryDate) === m)),
  }));
  const todays = all.filter((e) => e.kind === "payment" && e.entryDate === today);
  const totalDebit = money(views.reduce((s, v) => s + v.balance.totalDebit, 0));
  const totalCredit = money(views.reduce((s, v) => s + v.balance.totalCredit, 0));

  return {
    totals: {
      udhar: totalDebit,
      received: totalCredit,
      outstanding: money(views.reduce((s, v) => s + v.balance.outstanding, 0)),
      advance: money(views.reduce((s, v) => s + v.balance.advance, 0)),
      overdue: money(views.reduce((s, v) => s + v.balance.overdue, 0)),
      recoveryRate: totalDebit > 0 ? Math.round((Math.min(totalCredit, totalDebit) / totalDebit) * 100) : 0,
    },
    counts: {
      accounts: views.length,
      due: views.filter((v) => v.balance.outstanding > 0).length,
      overdue: views.filter((v) => v.balance.status === "overdue").length,
      advance: views.filter((v) => v.balance.status === "advance").length,
    },
    today: { amount: sum(todays), count: todays.length },
    monthly,
    topOutstanding: views
      .filter((v) => v.balance.outstanding > 0)
      .sort((a, b) => b.balance.outstanding - a.balance.outstanding)
      .slice(0, 5)
      .map((v) => ({ id: v.id, name: v.name, village: v.village, outstanding: v.balance.outstanding, status: v.balance.status })),
  };
};

// ---------- account banana / badalna ----------
const assertPhoneFree = async (shopId, phone, exceptId, transaction) => {
  if (!phone) return;
  const clash = await KhataAccount.findOne({ where: { shopId, phone, ...(exceptId ? { id: { [Op.ne]: exceptId } } : {}) }, attributes: ["id"], transaction });
  if (clash) throw fieldError(409, "KHATA_PHONE_EXISTS", "phone", { id: clash.id });
};

/** Mobile kisi app customer ka ho (aur us shop mein uska khata na ho) to jod do */
const findCustomerByPhone = async (shopId, phone, transaction) => {
  if (!phone) return null;
  const user = await User.findOne({ where: { phone }, include: [{ model: Role, as: "role", where: { scope: "self" }, attributes: [] }], attributes: ["id"], transaction });
  if (!user) return null;
  const taken = await KhataAccount.findOne({ where: { shopId, customerId: user.id }, attributes: ["id"], transaction });
  return taken ? null : user.id;
};

const createEntry = (values, transaction) => KhataEntry.create(values, { transaction });

// ---------- khata ke liye customer chunna (search dropdown) ----------
/**
 * Shop ke app customers: is shop par sign-up kiya YA yahan order kiya. Pichhle order ka naam/mobile/gaon/pata
 * (form bharne ke liye) + is shop mein khata pehle se hai to accountId.
 */
const CUSTOMERS_SQL = (filter) => `
  SELECT u.id, u.name, u.email, u.phone, ka.id AS "accountId",
         lo.contact_name AS "orderName", lo.contact_phone AS "orderPhone",
         lo.billing_address->>'city' AS village, lo.billing_address->>'address' AS address
  FROM users u
  JOIN roles r ON r.id = u.role_id AND r.scope = 'self'
  LEFT JOIN khata_accounts ka ON ka.shop_id = :shopId AND ka.customer_id = u.id
  LEFT JOIN LATERAL (
    SELECT o.contact_name, o.contact_phone, o.billing_address FROM orders o
    WHERE o.customer_id = u.id AND o.shop_id = :shopId ORDER BY o.created_at DESC LIMIT 1
  ) lo ON TRUE
  WHERE u.status = 'active'
    AND (u.shop_id = :shopId OR lo.contact_name IS NOT NULL)
    ${filter}`;

const toCustomerOption = (r) => ({
  id: r.id,
  name: r.name || r.orderName || r.email,
  email: r.email,
  phone: r.phone || r.orderPhone || null,
  village: r.village || null,
  address: r.address || null,
  accountId: r.accountId || null, // khata pehle se
});

export const searchCustomers = async (actor, { search, shopId: rawShopId, limit = 20 }) => {
  if (!isManager(actor)) throw new AppError("You do not have permission to do this", 403, { code: "PERMISSION_DENIED" });
  const shopId = await resolveActorShop(actor, rawShopId);
  const replacements = { shopId, limit };
  let filter = "";
  if (search) {
    replacements.search = `%${escapeLike(search)}%`;
    filter = "AND (u.name ILIKE :search OR u.email ILIKE :search OR u.phone ILIKE :search OR lo.contact_name ILIKE :search OR lo.contact_phone ILIKE :search)";
  }
  const rows = await sequelize.query(`${CUSTOMERS_SQL(filter)} ORDER BY COALESCE(u.name, lo.contact_name, u.email), u.id LIMIT :limit`, { replacements, type: QueryTypes.SELECT });
  return rows.map(toCustomerOption);
};

/** Chuna gaya customer is shop ka ho (sign-up / order) aur uska khata na ho */
const assertCustomerForShop = async (customerId, shopId, transaction) => {
  const [row] = await sequelize.query(`${CUSTOMERS_SQL("AND u.id = :customerId")}`, { replacements: { shopId, customerId }, type: QueryTypes.SELECT, transaction });
  if (!row) throw fieldError(400, "CUSTOMER_INVALID", "customerId");
  if (row.accountId) throw fieldError(409, "KHATA_CUSTOMER_EXISTS", "customerId", { id: row.accountId });
};

/** Naya khata (purana baaki ho to "opening" entry: + = udhar, - = advance) */
export const createAccount = async (actor, data) => {
  if (!isManager(actor)) throw notFound();
  const shopId = await resolveActorShop(actor, data.shopId);
  const id = await sequelize.transaction(async (transaction) => {
    if (data.customerId) await assertCustomerForShop(data.customerId, shopId, transaction);
    await assertPhoneFree(shopId, data.phone, null, transaction);
    const creditDays = data.creditDays ?? defaultCreditDays();
    const account = await KhataAccount.create(
      {
        shopId,
        customerId: data.customerId || (await findCustomerByPhone(shopId, data.phone, transaction)), // dropdown se chuna, warna mobile se
        name: data.name,
        phone: data.phone,
        village: data.village,
        address: data.address,
        creditDays,
        note: data.note,
        createdBy: actor.id,
      },
      { transaction }
    );
    if (data.openingBalance) {
      const date = data.openingDate || todayInIndia();
      const debit = data.openingBalance > 0;
      await createEntry(
        {
          accountId: account.id,
          shopId,
          entryDate: date,
          type: debit ? "debit" : "credit",
          kind: "opening",
          amount: Math.abs(data.openingBalance),
          dueDate: debit ? addDays(date, creditDays) : null,
          description: debit ? "Opening balance (previous udhar)" : "Opening balance (advance)",
          sourceKey: `opening:${account.id}`,
          createdBy: actor.id,
        },
        transaction
      );
    }
    return account.id;
  });
  return getAccount(actor, id);
};

export const updateAccount = async (actor, id, changes) => {
  await sequelize.transaction(async (transaction) => {
    const account = await findAccount(actor, id, { manage: true, transaction, lock: true });
    if (changes.phone !== undefined && changes.phone !== account.phone) {
      await assertPhoneFree(account.shopId, changes.phone, account.id, transaction);
      if (!account.customerId) changes.customerId = await findCustomerByPhone(account.shopId, changes.phone, transaction);
    }
    await account.update(changes, { transaction });
  });
  return getAccount(actor, id);
};

// ---------- entries ----------
const findBySource = (sourceKey, transaction) => KhataEntry.findOne({ where: { sourceKey }, attributes: ["id"], transaction });

/**
 * Shop: udhar / payment / adjustment. Account LOCK. requestId -> "req:<id>" (dobara submit = wahi entry).
 *   udhar      -> debit, due date (na di ho to tareekh + creditDays)
 *   payment    -> credit (baaki se zyada ho to advance banta hai), reference ke niyam payments jaise
 *   adjustment -> debit ya credit, wajah zaroori
 */
export const addEntry = async (actor, accountId, data) => {
  const result = await sequelize.transaction(async (transaction) => {
    const account = await findAccount(actor, accountId, { manage: true, transaction, lock: true });
    const sourceKey = `req:${data.requestId}`;
    const same = await findBySource(sourceKey, transaction);
    if (same) return { id: same.id, duplicate: true };
    if (account.status !== "active" && data.kind === "udhar") throw new AppError("This khata is closed", 409, { code: "KHATA_INACTIVE" });

    if (data.kind === "payment" && data.transactionId) {
      const clash = await KhataEntry.findOne({ where: { shopId: account.shopId, kind: "payment", method: data.method, transactionId: data.transactionId }, attributes: ["id"], transaction });
      if (clash) throw fieldError(409, "DUPLICATE_TRANSACTION", "transactionId");
    }
    const type = data.kind === "udhar" ? "debit" : data.kind === "payment" ? "credit" : data.direction;
    const dueDate = type === "debit" ? data.dueDate || addDays(data.entryDate, account.creditDays) : null;
    if (dueDate && dueDate < data.entryDate) throw fieldError(400, "DUE_DATE_BEFORE_ENTRY", "dueDate");

    const entry = await createEntry(
      {
        accountId: account.id,
        shopId: account.shopId,
        entryDate: data.entryDate,
        type,
        kind: data.kind,
        amount: data.amount,
        dueDate,
        method: data.kind === "payment" ? data.method : null,
        transactionId: data.kind === "payment" ? data.transactionId : null,
        description: data.description || (data.kind === "payment" ? `Payment received (${data.method})` : "Udhar"),
        note: data.note,
        sourceKey,
        createdBy: actor.id,
      },
      transaction
    );
    return { id: entry.id, duplicate: false };
  });
  return { entry: await getEntry(actor, result.id), duplicate: result.duplicate, account: await getAccount(actor, accountId) };
};

/**
 * Galat entry ki ulti entry (ek hi baar; asli entry wahi rehti hai).
 * Order / payments module se aayi entry nahi: wo payments mein refund se theek hoti hai.
 */
export const reverseEntry = async (actor, entryId, { reason }) => {
  const result = await sequelize.transaction(async (transaction) => {
    const found = await KhataEntry.findOne({ where: { id: entryId, ...(isManager(actor) ? manageWhere(actor) : { id: -1 }) }, attributes: ["id", "accountId"], transaction });
    if (!found) throw new AppError("Entry not found", 404, { code: "KHATA_ENTRY_NOT_FOUND" });
    await findAccount(actor, found.accountId, { manage: true, transaction, lock: true });
    const entry = await KhataEntry.findByPk(found.id, { transaction });
    if (entry.paymentId) throw new AppError("Order udhar is corrected by refunding the payment", 409, { code: "KHATA_ENTRY_FROM_ORDER" });
    if (entry.kind === "reversal") throw new AppError("A reversal cannot be reversed", 409, { code: "KHATA_REVERSAL_LOCKED" });
    if (await findBySource(`reverse:${entry.id}`, transaction)) throw new AppError("This entry is already reversed", 409, { code: "KHATA_ALREADY_REVERSED" });

    const today = todayInIndia();
    const opposite = await createEntry(
      {
        accountId: entry.accountId,
        shopId: entry.shopId,
        entryDate: today,
        type: entry.type === "debit" ? "credit" : "debit",
        kind: "reversal",
        amount: entry.amount,
        dueDate: entry.type === "credit" ? today : null, // payment ulta -> udhar turant due
        description: `Reversal of: ${entry.description}`.slice(0, 200),
        note: reason,
        reversalOfId: entry.id,
        sourceKey: `reverse:${entry.id}`,
        createdBy: actor.id,
      },
      transaction
    );
    return { id: opposite.id, accountId: entry.accountId };
  });
  return { entry: await getEntry(actor, result.id), account: await getAccount(actor, result.accountId) };
};

const entryInclude = [
  { model: Order, as: "order", attributes: ["id", "orderNumber"] },
  { model: User, as: "creator", attributes: ["id", "name"] },
  { model: KhataEntry, as: "reversalOf", attributes: ["id", "description", "entryDate"] },
];

const serializeEntry = (e, balance) => ({
  id: e.id,
  accountId: e.accountId,
  entryDate: e.entryDate,
  type: e.type,
  kind: e.kind,
  amount: money(e.amount),
  dueDate: e.dueDate,
  method: e.method,
  transactionId: e.transactionId,
  description: e.description,
  note: e.note,
  order: e.order ? { id: e.order.id, orderNumber: e.order.orderNumber } : null,
  paymentId: e.paymentId,
  reversalOf: e.reversalOf ? { id: e.reversalOf.id, description: e.reversalOf.description, entryDate: e.reversalOf.entryDate } : null,
  createdBy: e.creator ? { id: e.creator.id, name: e.creator.name } : null,
  createdAt: e.createdAt,
  ...(balance !== undefined ? { balance } : {}),
});

const getEntry = async (actor, id) => {
  const e = await KhataEntry.findByPk(id, { include: entryInclude });
  await findAccount(actor, e.accountId); // pahunch
  return serializeEntry(e);
};

/**
 * Ledger: tareekh-wise, har entry ke baad ka balance (running), naya pehle.
 * from/to: us beech ki entries + shuru ka balance (opening) + jod. Ulti ho chuki entries par "reversed".
 */
export const listEntries = async (actor, accountId, { from, to, page = 1, limit = 50 }) => {
  await findAccount(actor, accountId);
  const all = await KhataEntry.findAll({ where: { accountId }, include: entryInclude, order: [["entryDate", "ASC"], ["id", "ASC"]] });
  const running = withRunningBalance(all.map((e) => ({ id: e.id, entryDate: e.entryDate, type: e.type, amount: Number(e.amount) })));
  const balanceOf = new Map(running.map((r) => [r.id, r.balance]));
  const reversed = new Set(all.filter((e) => e.reversalOfId).map((e) => e.reversalOfId));

  const before = from ? running.filter((r) => r.entryDate < from) : [];
  const openingBalance = before.length ? before.at(-1).balance : 0;
  const inRange = all.filter((e) => (!from || e.entryDate >= from) && (!to || e.entryDate <= to));
  const sum = (type) => money(inRange.filter((e) => e.type === type).reduce((s, e) => s + Number(e.amount), 0));
  const closingBalance = inRange.length ? balanceOf.get(inRange.at(-1).id) : openingBalance;
  const desc = [...inRange].reverse();

  return {
    entries: desc.slice((page - 1) * limit, page * limit).map((e) => ({ ...serializeEntry(e, balanceOf.get(e.id)), reversed: reversed.has(e.id) })),
    period: { from: from || null, to: to || null, openingBalance, debit: sum("debit"), credit: sum("credit"), closingBalance },
    pagination: { page, limit, total: inRange.length, pages: Math.max(1, Math.ceil(inRange.length / limit)) },
  };
};

// ---------- payments module se (UDHAAR) ----------
/** Order ke customer ka is shop mein khata: customer se, warna mobile se (jodo), warna naya */
const accountForOrder = async (order, transaction) => {
  // Counter bill: chuna hua khata. Bina app account (customerId khaali) -> sirf mobile se (kisi aur ka khata kabhi nahi)
  let account = order.khataAccountId ? await KhataAccount.findOne({ where: { id: order.khataAccountId, shopId: order.shopId }, transaction }) : null;
  if (!account && order.customerId) account = await KhataAccount.findOne({ where: { shopId: order.shopId, customerId: order.customerId }, transaction });
  if (!account && order.contactPhone) {
    const byPhone = await KhataAccount.findOne({ where: { shopId: order.shopId, phone: order.contactPhone }, transaction });
    if (byPhone && !order.customerId) account = byPhone;
    else if (byPhone && !byPhone.customerId) account = await byPhone.update({ customerId: order.customerId }, { transaction });
    else if (!byPhone) {
      account = await KhataAccount.create(
        { shopId: order.shopId, customerId: order.customerId, name: order.contactName, phone: order.contactPhone, village: order.billingAddress?.city, address: order.billingAddress?.address, creditDays: defaultCreditDays() },
        { transaction }
      );
    }
  }
  account ??= await KhataAccount.create(
    { shopId: order.shopId, customerId: order.customerId, name: order.contactName, village: order.billingAddress?.city, creditDays: defaultCreditDays() },
    { transaction }
  );
  return KhataAccount.findByPk(account.id, { lock: transaction.LOCK.UPDATE, transaction });
};

/** Returns module: is order ka paisa khate mein jama ho sakta hai? (kiska khata: chuna hua / app customer / mobile) */
export const canCreditOrder = (order) => Boolean(order.khataAccountId || order.customerId || order.contactPhone);

/**
 * Payments listener: order par UDHAAR payment -> udhar (debit); uska refund -> udhar wapas (credit).
 * Maal wapsi (returns): naqad / online diya paisa bhi khate mein jama ho sakta hai - tab bhi refund ka method UDHAAR.
 * sourceKey "payment:<id>": wahi payment dobara aaye to dobara entry nahi.
 */
export const recordFromPayment = async ({ payment, order, creditToKhata = false }, { transaction }) => {
  if (payment.method !== "UDHAAR" || payment.status !== "SUCCESS") return;
  const sourceKey = `payment:${payment.id}`;
  if (await findBySource(sourceKey, transaction)) return;
  const account = await accountForOrder(order, transaction);
  const refund = payment.type === "refund";
  await createEntry(
    {
      accountId: account.id,
      shopId: order.shopId,
      entryDate: payment.paymentDate,
      type: refund ? "credit" : "debit",
      kind: refund ? (creditToKhata ? "adjustment" : "reversal") : "udhar",
      amount: payment.amount,
      dueDate: refund ? null : addDays(payment.paymentDate, account.creditDays),
      description: payment.salesReturnId ? `Order ${order.orderNumber}: goods returned (${payment.number})` : refund ? `Order ${order.orderNumber}: udhar returned (refund ${payment.number})` : `Order ${order.orderNumber} on udhar`,
      note: payment.note,
      orderId: order.id,
      paymentId: payment.id,
      sourceKey,
      createdBy: payment.recordedBy,
    },
    transaction
  );
};

/** Statement (PDF) ke liye: account + period ki entries (purane pehle) */
export const statementData = async (actor, accountId, { from, to }) => {
  const account = await getAccount(actor, accountId);
  const shop = await Shop.findByPk(account.shop.id);
  const ledger = await listEntries(actor, accountId, { from, to, page: 1, limit: 100_000 });
  return { account, shop, period: ledger.period, entries: [...ledger.entries].reverse() };
};
