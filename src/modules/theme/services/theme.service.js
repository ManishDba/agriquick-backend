import { randomUUID } from "node:crypto";
import AppSetting from "../models/appSetting.model.js";
import { Shop } from "../../shops/index.js";
import { saveImage, removeFile } from "../../../core/storage.js";
import AppError from "../../../core/AppError.js";
import { ASSET_KINDS, BANNER_LIMIT } from "../config/theme.options.js";

// Theme kahan rehti hai:
//   platform -> app_settings["theme.platform"]   (SUPER_ADMIN)
//   shop     -> shops.branding                   (SHOP_ADMIN apni shop; SUPER_ADMIN koi bhi)
// Dikhne wali theme = default (frontend) <- platform <- shop. Sirf badli hui values save hoti hain.
// target = { type: "platform" } | { type: "shop", shopId }

const PLATFORM_KEY = "theme.platform";

// ---------- padhna / likhna ----------
const loadShop = async (shopId) => {
  const shop = await Shop.findByPk(shopId);
  if (!shop) throw new AppError("Shop not found", 404, { code: "SHOP_NOT_FOUND" });
  return shop;
};

const readStored = async (target) => {
  if (target.type === "platform") {
    const row = await AppSetting.findByPk(PLATFORM_KEY);
    return { theme: row?.value || {}, updatedAt: row?.updatedAt || null };
  }
  const shop = await loadShop(target.shopId);
  return { theme: shop.branding || {}, updatedAt: shop.updatedAt, shop };
};

const writeStored = async (target, theme, actorId) => {
  if (target.type === "platform") {
    await AppSetting.upsert({ key: PLATFORM_KEY, value: theme, updatedBy: actorId });
  } else {
    await Shop.update({ branding: theme }, { where: { id: target.shopId } });
  }
};

// ---------- bahar bhejne layak (storage keys nahi) ----------
const publicTheme = (theme, { activeBannersOnly = false } = {}) => {
  const { brand = {}, banners = [], ...rest } = theme;
  const { logoKey, faviconKey, ...publicBrand } = brand; // eslint-disable-line no-unused-vars
  const list = banners
    .filter((b) => !activeBannersOnly || b.active)
    .map(({ imageKey, ...b }) => b); // eslint-disable-line no-unused-vars
  return { ...rest, brand: publicBrand, banners: list };
};

/** Admin screen ke liye: jo save hai (sirf overrides) */
export const getSettings = async (target) => {
  const { theme, updatedAt, shop } = await readStored(target);
  return {
    scope: target.type,
    shop: shop ? { id: shop.id, name: shop.name, logoUrl: shop.logoUrl } : null,
    theme: publicTheme(theme),
    updatedAt,
  };
};

/**
 * Theme save. Uploads (logo/favicon/banner images) client se nahi aate:
 * purani saved wali rakhi jaati hain. Jo banner list se hata, uski image bhi storage se hat jaati hai.
 */
export const updateSettings = async (target, input, actorId) => {
  const { theme: stored } = await readStored(target);
  const storedBanners = stored.banners || [];
  const byId = new Map(storedBanners.map((b) => [b.id, b]));

  for (const b of input.banners || []) {
    if (!byId.has(b.id)) throw new AppError("Banner not found", 400, { code: "BANNER_NOT_FOUND" });
  }

  const brandAssets = Object.fromEntries(
    ["logoUrl", "logoKey", "faviconUrl", "faviconKey"].filter((k) => stored.brand?.[k]).map((k) => [k, stored.brand[k]])
  );

  const next = { ...input, brand: { ...input.brand, ...brandAssets } };
  next.banners =
    input.banners === undefined
      ? storedBanners // banners na bheje to jaise the waise
      : input.banners.map((b) => ({ ...b, imageUrl: byId.get(b.id).imageUrl, imageKey: byId.get(b.id).imageKey }));

  await writeStored(target, next, actorId);

  const keep = new Set(next.banners.map((b) => b.id));
  for (const old of storedBanners) if (!keep.has(old.id)) await removeFile(old.imageKey);

  return getSettings(target);
};

/** Sab kuch default par (uploads bhi hat jaate hain) */
export const resetSettings = async (target, actorId) => {
  const { theme: stored } = await readStored(target);
  await writeStored(target, {}, actorId);
  await removeFile(stored.brand?.logoKey);
  await removeFile(stored.brand?.faviconKey);
  for (const b of stored.banners || []) await removeFile(b.imageKey);
  return getSettings(target);
};

// ---------- uploads ----------
const assertKind = (target, kind) => {
  if (!ASSET_KINDS[target.type].includes(kind)) {
    throw new AppError("This image cannot be changed here", 400, { code: "ASSET_KIND_INVALID" });
  }
};

export const uploadAsset = async (target, kind, image, actorId) => {
  assertKind(target, kind);
  const { theme } = await readStored(target);
  const folder = `theme/${target.type === "platform" ? "platform" : `shop-${target.shopId}`}`;

  if (kind === "banner") {
    const banners = theme.banners || [];
    if (banners.length >= BANNER_LIMIT) {
      throw new AppError("Banner limit reached", 400, { code: "BANNER_LIMIT", params: { max: BANNER_LIMIT } });
    }
    const { url, key } = await saveImage(image, folder);
    const banner = { id: randomUUID(), imageUrl: url, imageKey: key, title: "", subtitle: "", linkUrl: "", active: true };
    await writeStored(target, { ...theme, banners: [...banners, banner] }, actorId);
    return getSettings(target);
  }

  // logo / favicon: naya save -> phir purana hatao
  const { url, key } = await saveImage(image, folder);
  const oldKey = theme.brand?.[`${kind}Key`];
  await writeStored(target, { ...theme, brand: { ...theme.brand, [`${kind}Url`]: url, [`${kind}Key`]: key } }, actorId);
  await removeFile(oldKey);
  return getSettings(target);
};

export const removeAsset = async (target, kind, actorId) => {
  assertKind(target, kind);
  if (kind === "banner") throw new AppError("Remove banners from the list", 400, { code: "ASSET_KIND_INVALID" });
  const { theme } = await readStored(target);
  const brand = { ...theme.brand };
  const oldKey = brand[`${kind}Key`];
  delete brand[`${kind}Url`];
  delete brand[`${kind}Key`];
  await writeStored(target, { ...theme, brand }, actorId);
  await removeFile(oldKey);
  return getSettings(target);
};

// ---------- sabke liye (bina login): dikhne wali theme ----------
/**
 * Platform theme + (shop di ho aur chalu ho to) shop theme upar se.
 * Shop ka naam/logo shop module se. Sirf chalu banners.
 */
export const getEffectiveTheme = async (shopId) => {
  const platform = (await AppSetting.findByPk(PLATFORM_KEY))?.value || {};
  let theme = platform;
  let shopInfo = null;

  const id = Number(shopId);
  if (Number.isInteger(id) && id > 0) {
    const shop = await Shop.findOne({ where: { id, status: "active" } });
    if (shop) {
      const own = shop.branding || {};
      shopInfo = { id: shop.id, name: shop.name };
      theme = {
        ...platform,
        ...own,
        brand: {
          ...platform.brand,
          ...own.brand,
          name: shop.name,
          ...(shop.logoUrl ? { logoUrl: shop.logoUrl } : {}),
        },
        colors: {
          light: { ...platform.colors?.light, ...own.colors?.light },
          dark: { ...platform.colors?.dark, ...own.colors?.dark },
        },
        typography: { ...platform.typography, ...own.typography },
        radius: { ...platform.radius, ...own.radius },
        layout: { ...platform.layout, ...own.layout },
        // Shop ke apne banners hon to wahi, warna platform ke
        banners: own.banners?.length ? own.banners : platform.banners || [],
      };
    }
  }

  return { shop: shopInfo, theme: publicTheme(theme, { activeBannersOnly: true }) };
};
