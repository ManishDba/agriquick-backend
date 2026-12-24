import { Op, QueryTypes } from "sequelize";
import sequelize from "../../../config/db.js";
import AppError from "../../../core/AppError.js";
import { DeliveryPartner } from "../models/index.js";
import { User, Role, isPlatform } from "../../authentication/index.js";
import { Shop } from "../../shops/index.js";
import { Order } from "../../orders/index.js";
import { createUser, updateUser, updateUserStatus } from "../../access/index.js";
import { saveImage, removeFile } from "../../../core/storage.js";
import { PARTNER_ROLE_KEY, ACTIVE_ORDER_STATUSES } from "../config/delivery.options.js";

// Delivery partners. Partner = User (role DELIVERY_PARTNER): banana / badalna / band karna access module ke
// createUser / updateUser / updateUserStatus se (unique email + mobile, shop admin sirf apni shop) -> dohraav nahi.
// Extra jaankari (pata, photo, gaadi, availability, verification) DeliveryPartner mein.
// Kaun: platform sab (shop chunkar), shop + delivery.manage apni shop.

const money = (v) => Math.round(Number(v || 0) * 100) / 100;
const notFound = () => new AppError("Delivery partner not found", 404, { code: "PARTNER_NOT_FOUND" });
const escapeLike = (text) => text.replace(/[%_\\]/g, "\\$&");

export const isPartnerManager = (actor) => isPlatform(actor) || (actor.role.scope === "shop" && actor.permissions.includes("delivery.manage"));
const scopeWhere = (actor) => (isPlatform(actor) ? {} : { shopId: actor.shopId });

const partnerRole = { model: Role, as: "role", where: { key: PARTNER_ROLE_KEY }, attributes: [] };
const include = [partnerRole, { model: DeliveryPartner, as: "deliveryProfile", required: false }, { model: Shop, as: "shop", attributes: ["id", "name"] }];

const ACTIVE_SQL = `(SELECT COUNT(*)::int FROM orders o WHERE o.delivery_partner_id = "User"."id" AND o.status IN (${ACTIVE_ORDER_STATUSES.map((s) => `'${s}'`).join(", ")}))`;
const DELIVERED_SQL = `(SELECT COUNT(*)::int FROM orders o WHERE o.delivery_partner_id = "User"."id" AND o.status = 'DELIVERED')`;

const profileOf = (p) => ({
  address: p?.address || null,
  photoUrl: p?.photoUrl || null,
  vehicleType: p?.vehicleType || null,
  vehicleNumber: p?.vehicleNumber || null,
  licenseNumber: p?.licenseNumber || null,
  availability: p?.availability || "OFFLINE",
  verificationStatus: p?.verificationStatus || "PENDING",
  verificationNote: p?.verificationNote || null,
  verifiedAt: p?.verifiedAt || null,
  availabilityChangedAt: p?.availabilityChangedAt || null,
  locationSharing: Boolean(p?.locationSharing),
  locationConsentAt: p?.locationConsentAt || null,
});

const serialize = (u) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  phone: u.phone,
  status: u.status, // account (active / inactive / blocked)
  shop: u.shop ? { id: u.shop.id, name: u.shop.name } : null,
  lastLoginAt: u.lastLoginAt,
  createdAt: u.createdAt,
  ...profileOf(u.deliveryProfile),
  stats: { active: Number(u.get("activeCount") ?? 0), delivered: Number(u.get("deliveredCount") ?? 0) },
});

/** Actor ke scope ka partner (User row), warna 404 */
export const findPartner = async (actor, id, { transaction } = {}) => {
  const user = await User.findOne({
    where: { id, ...scopeWhere(actor) },
    include,
    attributes: { include: [[sequelize.literal(ACTIVE_SQL), "activeCount"], [sequelize.literal(DELIVERED_SQL), "deliveredCount"]] },
    transaction,
  });
  if (!user) throw notFound();
  return user;
};

const ensureProfile = async (userId, transaction) => {
  const [profile] = await DeliveryPartner.findOrCreate({ where: { userId }, defaults: { userId }, transaction });
  return profile;
};

/** Performance: kitne mile / pahunchaye / chal rahe / cancel, kaamyabi %, ausat samay, maal ki keemat */
const performanceOf = async (userId) => {
  const [row] = await sequelize.query(
    `SELECT COUNT(*)::int AS assigned,
            COUNT(*) FILTER (WHERE status = 'DELIVERED')::int AS delivered,
            COUNT(*) FILTER (WHERE status IN (:active))::int AS active,
            COUNT(*) FILTER (WHERE status = 'CANCELLED')::int AS cancelled,
            COUNT(*) FILTER (WHERE status = 'DELIVERED' AND delivered_at >= NOW() - INTERVAL '30 days')::int AS "deliveredLast30",
            COALESCE(SUM(grand_total) FILTER (WHERE status = 'DELIVERED'), 0) AS "deliveredValue",
            AVG(EXTRACT(EPOCH FROM (delivered_at - assigned_at)) / 60) FILTER (WHERE status = 'DELIVERED' AND assigned_at IS NOT NULL) AS "avgMinutes"
     FROM orders WHERE delivery_partner_id = :userId`,
    { replacements: { userId, active: ACTIVE_ORDER_STATUSES }, type: QueryTypes.SELECT }
  );
  const finished = row.delivered + row.cancelled;
  const [resp] = await sequelize.query(
    `SELECT COUNT(*) FILTER (WHERE status IN ('ACCEPTED', 'COMPLETED'))::int AS accepted, COUNT(*) FILTER (WHERE status = 'REJECTED')::int AS rejected,
            COUNT(*) FILTER (WHERE status = 'PENDING')::int AS waiting
     FROM order_assignments WHERE partner_id = :userId AND (status <> 'CANCELLED' OR responded_at IS NOT NULL)`,
    { replacements: { userId }, type: QueryTypes.SELECT }
  );
  const answered = resp.accepted + resp.rejected;
  return {
    rejected: resp.rejected,
    waiting: resp.waiting,
    acceptanceRate: answered ? Math.round((resp.accepted / answered) * 100) : null,
    assigned: row.assigned,
    delivered: row.delivered,
    active: row.active,
    cancelled: row.cancelled,
    deliveredLast30: row.deliveredLast30,
    deliveredValue: money(row.deliveredValue),
    avgDeliveryMinutes: row.avgMinutes === null ? null : Math.round(Number(row.avgMinutes)),
    successRate: finished ? Math.round((row.delivered / finished) * 100) : null,
  };
};

export const getPartner = async (actor, id) => {
  if (!isPartnerManager(actor)) throw notFound();
  const user = await findPartner(actor, id);
  return { ...serialize(user), performance: await performanceOf(user.id) };
};

// ---------- list ----------
export const listPartners = async (actor, { search, status, availability, verification, shopId, page = 1, limit = 20 }) => {
  if (!isPartnerManager(actor)) throw new AppError("You do not have permission to do this", 403, { code: "PERMISSION_DENIED" });
  const where = { ...scopeWhere(actor) };
  if (shopId && isPlatform(actor)) where.shopId = shopId;
  if (status) where.status = status;
  const and = [];
  if (availability) and.push(sequelize.where(sequelize.fn("COALESCE", sequelize.col("deliveryProfile.availability"), "OFFLINE"), availability));
  if (verification) and.push(sequelize.where(sequelize.fn("COALESCE", sequelize.col("deliveryProfile.verification_status"), "PENDING"), verification));
  if (search) {
    const like = { [Op.iLike]: `%${escapeLike(search)}%` };
    and.push({ [Op.or]: [{ name: like }, { email: like }, { phone: like }, { "$deliveryProfile.vehicle_number$": like }] });
  }
  if (and.length) where[Op.and] = and;

  const { rows, count } = await User.findAndCountAll({
    where,
    include,
    attributes: { include: [[sequelize.literal(ACTIVE_SQL), "activeCount"], [sequelize.literal(DELIVERED_SQL), "deliveredCount"]] },
    order: [["name", "ASC"], ["id", "ASC"]],
    limit,
    offset: (page - 1) * limit,
    distinct: true,
    subQuery: false,
  });
  const counts = await User.findAll({
    where: { ...scopeWhere(actor), ...(shopId && isPlatform(actor) ? { shopId } : {}), status: "active" },
    include: [partnerRole, { model: DeliveryPartner, as: "deliveryProfile", required: false, attributes: [] }],
    attributes: [[sequelize.fn("COALESCE", sequelize.col("deliveryProfile.availability"), "OFFLINE"), "availability"], [sequelize.fn("COUNT", sequelize.col("User.id")), "count"]],
    group: [sequelize.fn("COALESCE", sequelize.col("deliveryProfile.availability"), "OFFLINE")],
    raw: true,
  });
  return {
    partners: rows.map(serialize),
    availability: Object.fromEntries(["AVAILABLE", "BUSY", "OFFLINE"].map((a) => [a, Number(counts.find((c) => c.availability === a)?.count || 0)])),
    pagination: { page, limit, total: count, pages: Math.max(1, Math.ceil(count / limit)) },
  };
};

// ---------- banana / badalna ----------
const PROFILE_FIELDS = ["address", "vehicleType", "vehicleNumber", "licenseNumber"];
const pickProfile = (data) => Object.fromEntries(PROFILE_FIELDS.filter((f) => data[f] !== undefined).map((f) => [f, data[f]]));

const assertVehicleFree = async (vehicleNumber, exceptUserId) => {
  if (!vehicleNumber) return;
  const clash = await DeliveryPartner.findOne({ where: { vehicleNumber, ...(exceptUserId ? { userId: { [Op.ne]: exceptUserId } } : {}) }, attributes: ["userId"] });
  if (clash) {
    const err = new AppError("Another partner has this vehicle number", 409, { code: "VEHICLE_TAKEN" });
    err.details = { vehicleNumber: "VEHICLE_TAKEN" };
    throw err;
  }
};

/** Naya partner: User (access module, role DELIVERY_PARTNER) + profile. Email / mobile pehle se ho -> 409 (dohraav nahi) */
export const createPartner = async (actor, data) => {
  if (!isPartnerManager(actor)) throw notFound();
  if (isPlatform(actor) && !data.shopId) throw new AppError("Please choose a shop", 400, { code: "SHOP_REQUIRED" });
  await assertVehicleFree(data.vehicleNumber);
  const user = await createUser(actor, { name: data.name, email: data.email, phone: data.phone, roleKey: PARTNER_ROLE_KEY, shopId: data.shopId });
  await DeliveryPartner.create({ userId: user.id, ...pickProfile(data) });
  return getPartner(actor, user.id);
};

const activeCount = (userId, transaction) => Order.count({ where: { deliveryPartnerId: userId, status: ACTIVE_ORDER_STATUSES }, transaction });

export const updatePartner = async (actor, id, data) => {
  if (!isPartnerManager(actor)) throw notFound();
  const user = await findPartner(actor, id);
  if (data.shopId !== undefined && Number(data.shopId) !== Number(user.shopId)) {
    if (!isPlatform(actor)) throw new AppError("Only platform admins can move a partner to another shop", 403, { code: "PLATFORM_ONLY" });
    if (await activeCount(user.id)) throw new AppError("Finish or reassign this partner's deliveries first", 409, { code: "PARTNER_HAS_ACTIVE_DELIVERIES" });
  }
  await assertVehicleFree(data.vehicleNumber, user.id);
  const userChanges = Object.fromEntries(["name", "phone", "shopId"].filter((f) => data[f] !== undefined).map((f) => [f, data[f]]));
  if (Object.keys(userChanges).length) await updateUser(actor, user.id, userChanges);
  const profileChanges = pickProfile(data);
  if (Object.keys(profileChanges).length) await (await ensureProfile(user.id)).update(profileChanges);
  return getPartner(actor, user.id);
};

/** Account chalu / band (access module se: band karte hi sessions khatam). Chal rahi delivery ho to band nahi. */
export const setPartnerStatus = async (actor, id, { status }) => {
  if (!isPartnerManager(actor)) throw notFound();
  const user = await findPartner(actor, id);
  if (status !== "active" && (await activeCount(user.id))) {
    throw new AppError("Finish or reassign this partner's deliveries first", 409, { code: "PARTNER_HAS_ACTIVE_DELIVERIES" });
  }
  await updateUserStatus(actor, user.id, status);
  if (status !== "active") await (await ensureProfile(user.id)).update({ availability: "OFFLINE", availabilityChangedAt: new Date() });
  return getPartner(actor, user.id);
};

/** Kaagaz jaanche: VERIFIED (kab, kisne) / REJECTED (offline) / PENDING */
export const setVerification = async (actor, id, { status, note }) => {
  if (!isPartnerManager(actor)) throw notFound();
  const user = await findPartner(actor, id);
  const profile = await ensureProfile(user.id);
  await profile.update({
    verificationStatus: status,
    verificationNote: note,
    verifiedAt: status === "VERIFIED" ? new Date() : null,
    verifiedBy: status === "VERIFIED" ? actor.id : null,
    ...(status !== "VERIFIED" ? { availability: "OFFLINE", availabilityChangedAt: new Date() } : {}),
  });
  return getPartner(actor, user.id);
};

/** Availability badalna (shop ya partner khud). AVAILABLE ke liye: account chalu + verified */
export const changeAvailability = async (user, profile, availability) => {
  if (availability !== "OFFLINE") {
    if (user.status !== "active") throw new AppError("This partner's account is not active", 409, { code: "PARTNER_INACTIVE" });
    if (profile.verificationStatus !== "VERIFIED") throw new AppError("Verify this partner first", 409, { code: "PARTNER_NOT_VERIFIED" });
  }
  await profile.update({ availability, availabilityChangedAt: new Date() });
};

export const setAvailability = async (actor, id, { availability }) => {
  if (!isPartnerManager(actor)) throw notFound();
  const user = await findPartner(actor, id);
  await changeAvailability(user, await ensureProfile(user.id), availability);
  return getPartner(actor, user.id);
};

export const uploadPhoto = async (actor, id, image) => {
  if (!isPartnerManager(actor)) throw notFound();
  const user = await findPartner(actor, id);
  const profile = await ensureProfile(user.id);
  const saved = await saveImage(image, "delivery-partners");
  const old = profile.photoKey;
  await profile.update({ photoUrl: saved.url, photoKey: saved.key });
  await removeFile(old);
  return getPartner(actor, user.id);
};

export const removePhoto = async (actor, id) => {
  if (!isPartnerManager(actor)) throw notFound();
  const user = await findPartner(actor, id);
  const profile = await ensureProfile(user.id);
  const old = profile.photoKey;
  await profile.update({ photoUrl: null, photoKey: null });
  await removeFile(old);
  return getPartner(actor, user.id);
};

// ---------- order history ----------
const ORDER_GROUPS = { active: ACTIVE_ORDER_STATUSES, delivered: ["DELIVERED"], cancelled: ["CANCELLED"] };

/** deliveredFrom / deliveredTo (YYYY-MM-DD, IST din): sirf us beech pahunchaye (dashboard) */
export const partnerOrders = async (userId, { group, deliveredFrom, deliveredTo, page = 1, limit = 20 }) => {
  const where = { deliveryPartnerId: userId, ...(group ? { status: ORDER_GROUPS[group] } : {}) };
  if (deliveredFrom || deliveredTo) {
    where.deliveredAt = {
      ...(deliveredFrom ? { [Op.gte]: new Date(`${deliveredFrom}T00:00:00+05:30`) } : {}),
      ...(deliveredTo ? { [Op.lt]: new Date(new Date(`${deliveredTo}T00:00:00+05:30`).getTime() + 86_400_000) } : {}),
    };
  }
  const { rows, count } = await Order.findAndCountAll({
    where,
    attributes: ["id", "orderNumber", "status", "contactName", "contactPhone", "deliveryAddress", "grandTotal", "returnTotal", "amountPaid", "paymentMethod", "paymentStatus", "assignedAt", "deliveredAt", "createdAt", "itemCount"],
    include: [{ model: Shop, as: "shop", attributes: ["id", "name"] }],
    order: [["assignedAt", "DESC"], ["id", "DESC"]],
    limit,
    offset: (page - 1) * limit,
  });
  return {
    orders: rows.map((o) => ({
      id: o.id,
      orderNumber: o.orderNumber,
      status: o.status,
      contactName: o.contactName,
      contactPhone: o.contactPhone,
      deliveryAddress: o.deliveryAddress,
      itemCount: o.itemCount,
      grandTotal: money(o.grandTotal),
      amountDue: Math.max(0, money(Number(o.grandTotal) - Number(o.returnTotal) - Number(o.amountPaid))),
      paymentMethod: o.paymentMethod,
      paymentStatus: o.paymentStatus,
      assignedAt: o.assignedAt,
      deliveredAt: o.deliveredAt,
      shop: o.shop ? { id: o.shop.id, name: o.shop.name } : null,
    })),
    pagination: { page, limit, total: count, pages: Math.max(1, Math.ceil(count / limit)) },
  };
};

export const listPartnerOrders = async (actor, id, query) => {
  if (!isPartnerManager(actor)) throw notFound();
  const user = await findPartner(actor, id);
  return partnerOrders(user.id, query);
};

// Delivery partner khud
export const getMyProfile = async (actor) => {
  const user = await findPartner({ ...actor, role: { scope: "platform" } }, actor.id); // apna (scope check nahi chahiye)
  return { ...serialize(user), performance: await performanceOf(user.id) };
};

export { performanceOf, ensureProfile };
