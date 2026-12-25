import { Op } from "sequelize";
import sequelize from "../../../config/db.js";
import AppError from "../../../core/AppError.js";
import { CartItem } from "../models/index.js";
import { LIMITS } from "../config/cart.options.js";
import { resolveShoppingShop, loadVariantRows, allowsNegativeStock, packName, packState, negativeOk, maxQuantityFor, saleLine } from "./catalog.service.js";

// Customer ki cart: har (user + shop) ki alag, database mein (login ke baad bhi wahi).
// Daam hamesha aaj ka shop daam (catalog.service); stock/band packs har baar dobara jaanche jaate hain.
// Totals sirf khareedne layak lines ke (band / stock khatam wali lines gini nahi jaati).

const money = (v) => Math.round(Number(v || 0) * 100) / 100;
const itemNotFound = () => new AppError("Cart item not found", 404, { code: "CART_ITEM_NOT_FOUND" });

const toLine = (item, row, allowNegative) => {
  const quantity = item.quantity;
  if (!row) {
    // Pack ab is shop mein nahi (doosri shop ka ho gaya / mil nahi raha)
    return { id: item.id, variantId: item.variantId, productId: item.productId, quantity, issue: "unavailable", unitPrice: null, lineTotal: 0 };
  }
  const state = packState(row, allowNegative);
  const issue = state !== "ok" ? state : !negativeOk(row, allowNegative) && quantity > row.stock ? "low_stock" : null;
  const calc = saleLine({ price: row.price, quantity, gstRate: row.gstRate, taxInclusive: row.taxInclusive });
  const lineTotal = calc.gross;
  const addedPrice = item.addedPrice === null ? null : money(item.addedPrice);
  return {
    id: item.id,
    variantId: row.variantId,
    productId: row.productId,
    productName: row.productName,
    variantName: packName(row),
    sku: row.sku,
    packSize: row.packSize,
    unit: row.unit,
    brand: row.brandId ? { id: row.brandId, name: row.brandName } : null,
    category: row.categoryId ? { id: row.categoryId, name: row.categoryName } : null,
    image: row.image,
    unitPrice: row.price,
    mrp: row.mrp, // null = chhoot nahi
    offPercent: row.offPercent,
    lineSaved: money(row.saved * quantity),
    addedPrice,
    priceChanged: addedPrice !== null && addedPrice !== row.price,
    quantity,
    lineTotal,
    gstRate: row.gstRate,
    taxInclusive: row.taxInclusive,
    gstIncluded: row.taxInclusive ? calc.gst : 0,
    gstExtra: row.taxInclusive ? 0 : calc.gst,
    stock: Math.max(0, row.stock),
    maxQuantity: maxQuantityFor(row, allowNegative),
    issue, // null | low_stock | out_of_stock | unavailable
  };
};

/** Lines (DB ki cart ya guest ki browser cart) -> poori cart. Daam / stock / band ki jaanch ek hi jagah */
const cartFromItems = async (items, shopId, transaction) => {
  const [rows, allowNegative] = await Promise.all([
    loadVariantRows(shopId, { variantIds: items.map((i) => i.variantId) }, transaction),
    allowsNegativeStock(shopId, transaction),
  ]);
  const byVariant = new Map(rows.map((r) => [r.variantId, r]));
  const lines = items.map((item) => toLine(item, byVariant.get(item.variantId), allowNegative));

  // Band / stock khatam lines kharid mein nahi judti; kam stock wali line ki maatra ghatani padegi
  const buyable = lines.filter((l) => l.issue !== "unavailable" && l.issue !== "out_of_stock");
  const subtotal = money(buyable.reduce((s, l) => s + l.lineTotal, 0));
  const gstExtra = money(buyable.reduce((s, l) => s + l.gstExtra, 0));
  const issues = lines.filter((l) => l.issue).length;
  return {
    shopId,
    items: lines,
    summary: {
      itemCount: lines.length,
      totalQuantity: buyable.reduce((s, l) => s + l.quantity, 0),
      subtotal, // daam x maatra (GST-shamil daam jaisa likha)
      gstIncluded: money(buyable.reduce((s, l) => s + l.gstIncluded, 0)), // daam ke andar ka GST (jaankari)
      gstExtra, // upar se lagne wala GST (tax-exclusive products)
      total: money(subtotal + gstExtra),
      mrpSaved: money(buyable.reduce((s, l) => s + l.lineSaved, 0)), // MRP se kitna bacha
      issues,
    },
    ready: lines.length > 0 && issues === 0, // checkout ho sakta hai
  };
};

/** Poori cart (lines + totals). Orders module bhi isi se lega. */
export const buildCart = async (userId, shopId, { transaction } = {}) => {
  const items = await CartItem.findAll({ where: { userId, shopId }, order: [["createdAt", "ASC"], ["id", "ASC"]], transaction });
  return cartFromItems(items, shopId, transaction);
};

/**
 * Guest (bina login) ki cart: browser mein rakhi lines ka hisaab (wahi niyam). Kuch save nahi hota.
 * Line ka id = variantId (guest ke paas DB id nahi). shopId na ho to site ki shop (x-shop-id / default).
 */
export const previewGuestCart = async ({ shopId: rawShopId, items }, siteShopId) => {
  const shopId = await resolveShoppingShop({ shopId: siteShopId }, rawShopId);
  const lines = items.map((i) => ({ id: i.variantId, variantId: i.variantId, productId: null, quantity: i.quantity, addedPrice: null }));
  return cartFromItems(lines, shopId);
};

/**
 * Login ke baad guest cart account mein jodo (pehle se ho to maatra judti hai). Jo pack ab nahi milta / stock kam
 * hai wo chhod do aur batao (skipped) - baaki jud jaata hai.
 */
export const mergeGuestCart = async (actor, { shopId: rawShopId, items }) => {
  const shopId = await resolveShoppingShop(actor, rawShopId);
  const skipped = [];
  for (const item of items) {
    try {
      await addItem(actor, { shopId, variantId: item.variantId, quantity: item.quantity });
    } catch (err) {
      if (!err.code) throw err;
      skipped.push({ variantId: item.variantId, code: err.code });
    }
  }
  return { cart: await buildCart(actor.id, shopId), skipped };
};

// ---------- APIs ----------
export const getCart = async (actor, { shopId }) => buildCart(actor.id, await resolveShoppingShop(actor, shopId));

/** Stock / band jaanch: maatra x pack ek line (variant) ki */
const checkStock = (row, quantity, allowNegative) => {
  const state = packState(row, allowNegative);
  if (state === "unavailable") throw new AppError("This product is not available", 409, { code: "PRODUCT_UNAVAILABLE" });
  if (negativeOk(row, allowNegative)) return;
  if (state === "out_of_stock") throw new AppError("Out of stock", 409, { code: "OUT_OF_STOCK" });
  if (quantity > row.stock) {
    throw new AppError("Not enough stock", 409, { code: "STOCK_INSUFFICIENT", params: { available: Math.floor(row.stock) } });
  }
};

/**
 * Pack jodo (pehle se ho to maatra badhao). Stock aur band-pack ki jaanch, row lock ke saath
 * (ek saath do baar "Add" se maatra galat na ho).
 */
export const addItem = async (actor, { shopId: rawShopId, variantId, quantity }) => {
  const shopId = await resolveShoppingShop(actor, rawShopId);
  await sequelize.transaction(async (transaction) => {
    const [row] = await loadVariantRows(shopId, { variantIds: [variantId] }, transaction);
    if (!row) throw new AppError("Product pack not found", 404, { code: "VARIANT_NOT_FOUND" });

    const where = { userId: actor.id, shopId, variantId };
    const others = await CartItem.count({ where: { userId: actor.id, shopId, variantId: { [Op.ne]: variantId } }, transaction });
    const [item] = await CartItem.findOrCreate({
      where,
      defaults: { ...where, productId: row.productId, quantity: 0, addedPrice: row.price },
      transaction,
    });
    const locked = await CartItem.findByPk(item.id, { lock: transaction.LOCK.UPDATE, transaction });
    if (locked.quantity === 0 && others >= LIMITS.items) {
      throw new AppError("Cart is full", 409, { code: "CART_FULL", params: { max: LIMITS.items } });
    }

    const next = locked.quantity + quantity;
    if (next > LIMITS.quantity) throw new AppError("Quantity too high", 409, { code: "QUANTITY_TOO_HIGH", params: { max: LIMITS.quantity } });
    checkStock(row, next, await allowsNegativeStock(shopId, transaction));
    await locked.update({ quantity: next, addedPrice: row.price }, { transaction });
  });
  return buildCart(actor.id, shopId);
};

const findOwnItem = async (actor, itemId, transaction) => {
  const item = await CartItem.findOne({ where: { id: itemId, userId: actor.id }, lock: transaction?.LOCK.UPDATE, transaction });
  if (!item) throw itemNotFound();
  return item;
};

/**
 * Maatra badlo. Badhane par stock jaanch; ghatane par nahi (kam stock wali line theek karne ke liye).
 * Band pack ki maatra nahi badalti: sirf hata sakte hain.
 */
export const updateItem = async (actor, itemId, { quantity }) => {
  const shopId = await sequelize.transaction(async (transaction) => {
    const item = await findOwnItem(actor, itemId, transaction);
    const [row] = await loadVariantRows(item.shopId, { variantIds: [item.variantId] }, transaction);
    if (!row || !row.sellable) throw new AppError("This product is not available", 409, { code: "PRODUCT_UNAVAILABLE" });
    if (quantity > item.quantity) checkStock(row, quantity, await allowsNegativeStock(item.shopId, transaction));
    await item.update({ quantity }, { transaction });
    return item.shopId;
  });
  return buildCart(actor.id, shopId);
};

export const removeItem = async (actor, itemId) => {
  const item = await findOwnItem(actor, itemId);
  await item.destroy();
  return buildCart(actor.id, item.shopId);
};

export const clearCart = async (actor, { shopId: rawShopId }) => {
  const shopId = await resolveShoppingShop(actor, rawShopId);
  await CartItem.destroy({ where: { userId: actor.id, shopId } });
  return buildCart(actor.id, shopId);
};

/**
 * Checkout se pehle pakki jaanch: khaali cart, band pack, stock khatam/kam -> 409 CART_NOT_READY
 * (errors: { "items.<lineId>": issue } taaki screen sahi line dikhaye). Theek ho to cart.
 * Orders module transaction ke andar isi ko bulaye: assertCartReady(userId, shopId, { transaction }).
 */
export const assertCartReady = async (userId, shopId, { transaction } = {}) => {
  const cart = await buildCart(userId, shopId, { transaction });
  if (!cart.items.length) throw new AppError("Your cart is empty", 409, { code: "CART_EMPTY" });
  if (!cart.ready) {
    const err = new AppError("Some items in your cart need attention", 409, { code: "CART_NOT_READY", params: { count: cart.summary.issues } });
    err.details = Object.fromEntries(cart.items.filter((l) => l.issue).map((l) => [`items.${l.id}`, l.issue]));
    throw err;
  }
  return cart;
};

export const validateCart = async (actor, { shopId }) => assertCartReady(actor.id, await resolveShoppingShop(actor, shopId));
