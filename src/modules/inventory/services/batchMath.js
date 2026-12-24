// Batch ke niyam: chhote, pure functions (tests seedhe jaanchte hain). Database yahan nahi.
//   batch = { id, quantity, expiryDate: "YYYY-MM-DD" | null }
//   bina batch ka maal (unbatched) = kul stock - batches ka jod

export const qty = (v) => Math.round(Number(v || 0) * 1000) / 1000;

/** Expiry ke din tak bikta hai; agle din se khatam */
export const isExpired = (batch, today) => Boolean(batch.expiryDate) && batch.expiryDate < today;

/** Kitne din bache (aaj = 0, beet gaya = minus); expiry na ho to null */
export const daysLeft = (expiryDate, today) =>
  expiryDate ? Math.round((Date.parse(`${expiryDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000) : null;

/** Sabse pehle khatam hone wala pehle (FEFO); bina expiry wale aakhir mein */
export const byExpiry = (a, b) => (a.expiryDate || "9999-12-31").localeCompare(b.expiryDate || "9999-12-31") || a.id - b.id;

/** Kul stock + batches -> { expired, unbatched, sellable } */
export const stockState = (total, batches, today) => {
  const sum = (list) => qty(list.reduce((s, b) => s + Number(b.quantity), 0));
  const expired = sum(batches.filter((b) => isExpired(b, today)));
  return { expired, unbatched: qty(total - sum(batches)), sellable: qty(total - expired) };
};

/**
 * Maal kahan se nikle -> { allocations: [{ batchId | null, quantity }], short }
 *   sale    : FEFO (expired kabhi nahi), phir bina batch ka
 *   expired : sabse purani expiry pehle, phir bina batch ka
 *   adjust  : pehle bina batch ka, phir FEFO (expired samet)
 * whole: sirf poori ginti (counter billing: bill ki line mein aadha pack nahi)
 * short: itna kahin nahi mila (0 = poora mil gaya)
 */
export const planRemoval = ({ batches, unbatched, quantity, today, mode = "sale", whole = false }) => {
  const usable = batches.filter((b) => Number(b.quantity) > 0 && (mode !== "sale" || !isExpired(b, today))).sort(byExpiry);
  const sources = usable.map((b) => ({ batchId: b.id, available: qty(b.quantity) }));
  const loose = { batchId: null, available: Math.max(0, qty(unbatched)) };
  if (mode === "adjust") sources.unshift(loose);
  else sources.push(loose);

  let left = qty(quantity);
  const allocations = [];
  for (const s of sources) {
    if (left <= 0) break;
    const take = qty(Math.min(left, whole ? Math.floor(s.available) : s.available));
    if (take <= 0) continue;
    allocations.push({ batchId: s.batchId, quantity: take });
    left = qty(left - take);
  }
  return { allocations, short: left };
};
