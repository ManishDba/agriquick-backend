// Scalable: har request kis shop ke liye hai, ye req.shopId mein milega.
// Frontend "x-shop-id" header bhejega. Abhi ek hi shop hai to
// DEFAULT_SHOP_ID (.env) use hoga. Baad mein multiple shops ke liye
// modules sirf req.shopId se data filter karenge, code badalna nahi padega.

const shopContext = (req, res, next) => {
  req.shopId = req.get("x-shop-id") || process.env.DEFAULT_SHOP_ID || null;
  next();
};

export default shopContext;
