// Theme settings validator. Sirf jaani-pehchaani fields bachti hain; khaali/null = default use karo.
// errors = { "colors.light.primary": "COLOR_INVALID", ... }
// Upload wali cheezein (logo, favicon, banner image) yahan nahi aati: wo asset APIs se.
import { str, parseHttpUrl } from "../../../core/validation.js";
import { MODES, COLOR_KEYS, FONT_KEYS, LAYOUT, RADIUS_LIMITS, BANNER_LIMIT } from "../config/theme.options.js";

const HEX_RE = /^#[0-9a-f]{6}$/i;
const isBlank = (v) => v === undefined || v === null || v === "";
const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});

/** Banner link: app ke andar ("/products") ya https/http URL. javascript: jaise nahi. */
const safeLink = (raw) => {
  const link = str(raw);
  if (!link) return "";
  if (link.length > 300) return null;
  if (link.startsWith("/") && !link.startsWith("//")) return link;
  return parseHttpUrl(link);
};

/**
 * scope: "platform" | "shop"  (shop ka naam/logo shop module se aata hai, isliye shop par brand.name nahi)
 */
export const themeValidator = (data, { scope = "platform" } = {}) => {
  const errors = {};
  const value = {};
  const set = (group, key, v) => {
    value[group] = value[group] || {};
    value[group][key] = v;
  };

  // Brand
  const brand = obj(data.brand);
  if (scope === "platform" && !isBlank(brand.name)) {
    const name = str(brand.name);
    if (name.length < 2 || name.length > 60) errors["brand.name"] = "BRAND_NAME_INVALID";
    else set("brand", "name", name);
  }
  // Logo ke saath naam dikhe? (naam vaikalpik - band = sirf logo)
  if (typeof brand.showName === "boolean") set("brand", "showName", brand.showName);
  // Naam ke do rang (hare header par): "Agri" + "Quick" - khaali = default (safed + accent)
  for (const key of ["nameColor", "nameAccent"]) {
    if (isBlank(brand[key])) continue;
    const hex = str(brand[key]).toLowerCase();
    if (!HEX_RE.test(hex)) errors[`brand.${key}`] = "COLOR_INVALID";
    else set("brand", key, hex);
  }
  if (!isBlank(brand.tagline)) {
    const tagline = str(brand.tagline);
    if (tagline.length > 120) errors["brand.tagline"] = "TAGLINE_TOO_LONG";
    else if (tagline) set("brand", "tagline", tagline);
  }

  // Rang: light/dark ke liye primary, secondary, accent (#RRGGBB)
  const colors = obj(data.colors);
  for (const mode of ["light", "dark"]) {
    const palette = obj(colors[mode]);
    for (const key of COLOR_KEYS) {
      if (isBlank(palette[key])) continue;
      const hex = str(palette[key]).toLowerCase();
      if (!HEX_RE.test(hex)) errors[`colors.${mode}.${key}`] = "COLOR_INVALID";
      else {
        value.colors = value.colors || {};
        value.colors[mode] = { ...value.colors[mode], [key]: hex };
      }
    }
  }

  // Fonts
  const typography = obj(data.typography);
  for (const key of ["heading", "body"]) {
    if (isBlank(typography[key])) continue;
    if (!FONT_KEYS.includes(typography[key])) errors[`typography.${key}`] = "FONT_INVALID";
    else set("typography", key, typography[key]);
  }

  // Kono ki golai (px)
  const radius = obj(data.radius);
  for (const [key, [min, max]] of Object.entries(RADIUS_LIMITS)) {
    if (isBlank(radius[key])) continue;
    const n = Number(radius[key]);
    if (!Number.isInteger(n) || n < min || n > max) errors[`radius.${key}`] = "RADIUS_INVALID";
    else set("radius", key, n);
  }

  // Layout
  const layout = obj(data.layout);
  for (const [key, allowed] of Object.entries(LAYOUT)) {
    if (isBlank(layout[key])) continue;
    if (!allowed.includes(layout[key])) errors[`layout.${key}`] = "LAYOUT_INVALID";
    else set("layout", key, layout[key]);
  }

  if (!isBlank(data.defaultMode)) {
    if (!MODES.includes(data.defaultMode)) errors.defaultMode = "THEME_INVALID";
    else value.defaultMode = data.defaultMode;
  }

  // Banners: image upload API se aati hai; yahan sirf text, link, chalu/band aur kram
  if (data.banners !== undefined) {
    if (!Array.isArray(data.banners) || data.banners.length > BANNER_LIMIT) {
      errors.banners = "BANNERS_INVALID";
    } else {
      value.banners = [];
      data.banners.forEach((b, i) => {
        const banner = obj(b);
        const id = str(banner.id);
        const title = str(banner.title);
        const subtitle = str(banner.subtitle);
        const linkUrl = safeLink(banner.linkUrl);
        if (!id) errors[`banners.${i}.id`] = "BANNER_INVALID";
        if (title.length > 80) errors[`banners.${i}.title`] = "BANNER_TITLE_TOO_LONG";
        if (subtitle.length > 160) errors[`banners.${i}.subtitle`] = "BANNER_SUBTITLE_TOO_LONG";
        if (linkUrl === null) errors[`banners.${i}.linkUrl`] = "LINK_INVALID";
        value.banners.push({ id, title, subtitle, linkUrl: linkUrl || "", active: banner.active !== false });
      });
    }
  }

  return { value, errors };
};

/** Route middleware ke liye: scope route se tay hota hai */
export const platformThemeValidator = (data) => themeValidator(data, { scope: "platform" });
export const shopThemeValidator = (data) => themeValidator(data, { scope: "shop" });
