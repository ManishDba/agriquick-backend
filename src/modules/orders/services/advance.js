// COD ka advance (pehle online diya jaane wala hissa). Pure functions: orders + payments dono use karte hain.
const money = (v) => Math.round(Number(v || 0) * 100) / 100;

/** Poore rupaye mein, upar ki taraf (25% of 101 -> 26), total se zyada kabhi nahi */
export const advanceFor = (total, percent) => (percent > 0 ? Math.min(money(total), Math.ceil(money((money(total) * percent) / 100))) : 0);

/** Advance ka kitna abhi baaki (dukaan par darj paisa bhi ginta hai; chhoot se total ghata to usse zyada nahi) */
export const advanceDue = (order) => {
  if (order.status !== "PENDING") return 0;
  const due = money(Number(order.grandTotal) - Number(order.returnTotal) - Number(order.amountPaid));
  return Math.max(0, Math.min(due, money(Number(order.advanceAmount || 0) - Number(order.amountPaid))));
};
