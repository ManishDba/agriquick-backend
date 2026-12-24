// Wapsi ka hisaab: chhote, pure functions (tests seedhe jaanchte hain).

export const money = (v) => Math.round(Number(v || 0) * 100) / 100;
export const qty = (v) => Math.round(Number(v || 0) * 1000) / 1000;

/**
 * Line ki rakam ka hissa. Kai baar mein thoda-thoda lautane par jod hamesha poori line ke barabar (paisa idhar-udhar nahi):
 * ab tak ka kul hissa nikaalo, usme se pehle de chuke ghatao.
 *   ("100.00", 3, 0, 0, 1) -> 33.33;  phir (.., 1, 33.33, 1) -> 33.34;  phir (.., 2, 66.67, 1) -> 33.33
 */
export const shareOf = (lineAmount, lineQuantity, returnedQuantity, returnedAmount, quantity) => {
  const upto = Math.min(1, qty(Number(returnedQuantity) + Number(quantity)) / Number(lineQuantity));
  return Math.max(0, money(money(Number(lineAmount) * upto) - Number(returnedAmount)));
};

/**
 * Biki line kis batch se gayi: [{ batchId | null, batchNumber, expiryDate, quantity }].
 * Batch darj na ho (purana order / bina batch ka maal) -> bacha hissa batchId null.
 */
export const soldParts = (quantity, batches) => {
  const map = new Map();
  for (const b of batches || []) {
    if (!b.batchId || !(Number(b.quantity) > 0)) continue;
    const old = map.get(b.batchId);
    map.set(b.batchId, { batchId: b.batchId, batchNumber: b.batchNumber || null, expiryDate: b.expiryDate || null, quantity: qty((old?.quantity || 0) + Number(b.quantity)) });
  }
  const parts = [...map.values()];
  const loose = qty(Number(quantity) - parts.reduce((s, p) => s + p.quantity, 0));
  if (loose > 0) parts.push({ batchId: null, batchNumber: null, expiryDate: null, quantity: loose });
  return parts;
};

/** Is wapsi ka maal stock mein jayega? expiryDate ke din tak bikta hai */
export const stockResult = ({ condition, expiryDate, variantId }, today) => {
  if (condition !== "sellable") return "NOT_SELLABLE";
  if (expiryDate && expiryDate < today) return "EXPIRED";
  return variantId ? "RESTOCKED" : "PRODUCT_REMOVED";
};

/** Refund records -> ek haalat. Khate wala hissa bhi SUCCESS refund hai */
export const refundStatusOf = (refundAmount, refunds) => {
  if (money(refundAmount) <= 0) return "NONE";
  if (refunds.some((r) => r.status === "PENDING")) return "PENDING";
  const done = money(refunds.filter((r) => r.status === "SUCCESS").reduce((s, r) => s + Number(r.amount), 0));
  return done + 0.001 >= money(refundAmount) ? "SUCCESS" : "FAILED";
};
