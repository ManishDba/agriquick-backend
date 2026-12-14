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

// Paisa sach mein aaya / wapas gaya - kisi bhi raaste se (haath se, online gateway, gateway refund).
// Suchna jaise kaam ke liye (khata ka hisaab onPaymentSuccess par hi rehta hai). Isi transaction mein.
//   onPaymentCompleted(async ({ payment, order }, { transaction }) => { ... })   payment.type: payment | refund
const completedListeners = [];
export const onPaymentCompleted = (listener) => {
  completedListeners.push(listener);
};
export const emitPaymentCompleted = async (payload, options) => {
  for (const listener of completedListeners) await listener(payload, options);
};
