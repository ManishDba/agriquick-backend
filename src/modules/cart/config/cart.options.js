// Cart / wishlist ki seemayein. Frontend bhi yahi rakhta hai
// (agriquick-frontend/src/modules/cart/config/cartOptions.js) - dono saath badlo.
export const LIMITS = {
  items: 30, // ek shop ki cart mein alag-alag pack
  quantity: 999, // ek pack ki maatra (ginti: 2 bori, 3 bottle)
  wishlist: 100,
};

// Cart line / catalog pack ki haalat
//   ok           -> khareed sakte hain
//   low_stock    -> cart ki maatra jitna stock nahi (kam karo)
//   out_of_stock -> stock khatam
//   unavailable  -> product/pack band, ya shop mein nahi bikta
export const LINE_ISSUES = ["low_stock", "out_of_stock", "unavailable"];

// Catalog sorting
export const CATALOG_SORTS = ["popular", "name_asc", "price_asc", "price_desc", "newest"]; // popular = is shop mein zyada bika
