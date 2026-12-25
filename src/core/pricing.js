// MRP aur chhoot ka hisaab: ek hi jagah (dukaan, cart, billing, admin).
// MRP mein saare tax shamil hote hain; bikri daam mein GST alag se lagta ho to tulna GST jodkar.

const money = (v) => Math.round(Number(v || 0) * 100) / 100;

/** Grahak ek pack ka asal mein kitna deta hai (GST samet) */
export const payablePrice = ({ price, gstRate, taxInclusive }) => (taxInclusive ? money(price) : money(price * (1 + Number(gstRate || 0) / 100)));

/**
 * -> { mrp, saved, offPercent }   mrp null = nahi likha, ya daam MRP se kam nahi (grahak ko kuch nahi dikhana)
 * offPercent neeche ki taraf gol (19.9 -> 19): zyada chhoot ka daava kabhi nahi.
 */
export const mrpOffer = ({ mrp, price, gstRate, taxInclusive }) => {
  if (mrp == null || price == null) return { mrp: null, saved: 0, offPercent: 0 };
  const saved = money(Number(mrp) - payablePrice({ price, gstRate, taxInclusive }));
  if (saved <= 0) return { mrp: null, saved: 0, offPercent: 0 };
  return { mrp: money(mrp), saved, offPercent: Math.floor((saved * 100) / Number(mrp) + 1e-9) };
};

/** Bikri daam (GST samet) MRP se upar? */
export const isAboveMrp = ({ mrp, price, gstRate, taxInclusive }) => mrp != null && price != null && payablePrice({ price, gstRate, taxInclusive }) > Number(mrp);
