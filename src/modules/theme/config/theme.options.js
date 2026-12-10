// Theme mein kya-kya chuna ja sakta hai. Frontend bhi yahi list rakhta hai
// (agriquick-frontend/src/theme/theme.options.js) - dono saath badlo.

export const MODES = ["light", "dark", "system"];
export const COLOR_KEYS = ["primary", "secondary", "accent"];

// Fonts frontend next/font se load karta hai; yahan sirf naam (key)
export const FONT_KEYS = ["wix-madefor", "instrument-sans", "poppins", "mukta", "noto-sans"];

export const LAYOUT = {
  density: ["comfortable", "compact"],
  sidebar: ["brand", "light"], // brand = gehra rang (reference design), light = safed
  contentWidth: ["default", "wide", "full"],
};

export const RADIUS_LIMITS = { base: [0, 24], card: [0, 32] }; // px

export const BANNER_LIMIT = 5;

// Upload hone wali cheezein. Shop ka logo shops module sambhalta hai (/api/shops/:id/logo).
export const ASSET_KINDS = {
  platform: ["logo", "favicon", "banner"],
  shop: ["favicon", "banner"],
};
