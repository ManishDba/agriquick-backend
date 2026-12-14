// Payment / refund SUCCESS hone par doosre modules ka kaam (jaise khata: UDHAAR payment = udhar entry).
// Payments module unhe nahi jaanta: wo yahan listener jodte hain.
//   onPaymentSuccess(async ({ payment, order, actor }, { transaction }) => { ... })
// Listener ISI transaction mein: wo fail ho to payment bhi wapas (aadha kaam nahi).
const listeners = [];

export const onPaymentSuccess = (listener) => {
  listeners.push(listener);
};

export const emitPaymentSuccess = async (payload, options) => {
  for (const listener of listeners) await listener(payload, options);
};
