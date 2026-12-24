// Batch khatam hone wale hain -> doosre modules (jaise notifications). Inventory unhe nahi jaanta.
//   onBatchesExpiring(async ({ shopId, days, batches }, { transaction }) => { ... })   days: 30 | 15 | 7 | 0 (khatam)
const listeners = [];
export const onBatchesExpiring = (listener) => {
  listeners.push(listener);
};
export const emitBatchesExpiring = async (payload, options) => {
  for (const listener of listeners) await listener(payload, options);
};
