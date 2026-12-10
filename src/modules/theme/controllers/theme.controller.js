import * as themes from "../services/theme.service.js";

// Sabke liye (login nahi). ?shopId=5 -> us shop ki theme; ?shopId=none -> sirf platform theme;
// shopId na ho -> header wali shop (x-shop-id). Admin save kare to turant dikhe: browser cache nahi.
export const effective = async (req, res) => {
  res.set("Cache-Control", "no-cache");
  res.json({ success: true, ...(await themes.getEffectiveTheme(req.query.shopId ?? req.shopId)) });
};

export const get = async (req, res) => {
  res.json({ success: true, ...(await themes.getSettings(req.themeTarget)) });
};

export const update = async (req, res) => {
  res.json({ success: true, ...(await themes.updateSettings(req.themeTarget, req.validated, req.user.id)) });
};

export const reset = async (req, res) => {
  res.json({ success: true, ...(await themes.resetSettings(req.themeTarget, req.user.id)) });
};

export const uploadAsset = async (req, res) => {
  res.json({ success: true, ...(await themes.uploadAsset(req.themeTarget, req.params.kind, req.image, req.user.id)) });
};

export const removeAsset = async (req, res) => {
  res.json({ success: true, ...(await themes.removeAsset(req.themeTarget, req.params.kind, req.user.id)) });
};
