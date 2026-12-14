// Order ke status badalne par doosre modules ka kaam (jaise invoices: CONFIRMED par bill).
// Orders module unhe nahi jaanta: wo yahan apna listener jod dete hain.
//   onOrderStatusChange(async ({ order, from, to, actor }, { transaction }) => { ... })
// Listener ISI transaction mein chalta hai: wo fail ho to status badlaav bhi wapas (aadha kaam nahi).
const listeners = [];

export const onOrderStatusChange = (listener) => {
  listeners.push(listener);
};

export const emitOrderStatusChange = async (payload, options) => {
  for (const listener of listeners) await listener(payload, options);
};

// Naya order bana (jaise notifications: shop ko suchna). Isi transaction mein.
//   onOrderPlaced(async ({ order, actor }, { transaction }) => { ... })
const placedListeners = [];
export const onOrderPlaced = (listener) => {
  placedListeners.push(listener);
};
export const emitOrderPlaced = async (payload, options) => {
  for (const listener of placedListeners) await listener(payload, options);
};
