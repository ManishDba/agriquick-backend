// Product ke chunne wale options. Frontend bhi yahi list rakhta hai
// (agriquick-frontend/src/modules/products/config/productOptions.js) - dono saath badlo.

// Pack size kis unit mein (50 kg ka bag, 500 ml ki bottle...)
export const UNITS = ["kg", "g", "l", "ml", "pcs", "packet", "bag", "bottle", "box"];

// India ke GST slab (%)
export const GST_RATES = [0, 0.25, 3, 5, 12, 18, 28];

export const PRODUCT_STATUSES = ["active", "inactive"];

export const LIMITS = {
  variants: 20,
  images: 6,
  specifications: 40, // product ki specs (label: value) ki ginti
};

// List ki sorting
export const SORTS = ["name_asc", "name_desc", "newest", "oldest", "price_asc", "price_desc"];
