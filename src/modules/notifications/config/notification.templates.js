// Default sandesh (code mein). Admin inhe DB (notification_templates) se badal sakta hai: key + raasta + bhasha.
//
// EVENTS: har suchna ka prakaar -> shreni (preferences), variables (template mein {naam}), namoona data (preview).
// TEMPLATES: key = event ya event.VARIANT (jaise delivery.status.ARRIVING)
//   channels -> kin raaston par default chalu (admin DB se kisi raaste ko band / chalu kar sakta hai)
//   en / hi  -> { title, body, sms? }   EMAIL: subject = title, text = body
//                                         SMS / WHATSAPP: sms, na ho to "AgriQuick: title. body"
// Paise ({amount}...) aur taarikh ({dueDate}...) bhasha ke hisaab se apne aap likhe jaate hain.

const ORDER_VARS = ["orderNumber", "shopName"];

export const EVENTS = {
  "auth.otp": { category: "security", sensitive: true, vars: ["code", "minutes"], sample: { code: "482913", minutes: 10 } },

  "order.placed": { category: "orders", vars: [...ORDER_VARS, "customerName", "amount", "items"], sample: { orderNumber: "AQ-1024", shopName: "Kisan Kendra", customerName: "Ramesh Patil", amount: 2450, items: 3 } },
  "order.status": { category: "orders", vars: [...ORDER_VARS, "reason"], sample: { orderNumber: "AQ-1024", shopName: "Kisan Kendra", reason: "Out of stock" } },
  "order.cancelled": { category: "orders", vars: [...ORDER_VARS, "customerName", "reason"], sample: { orderNumber: "AQ-1024", shopName: "Kisan Kendra", customerName: "Ramesh Patil", reason: "Ordered by mistake" } },

  "payment.received": { category: "payments", vars: [...ORDER_VARS, "amount", "number", "method"], sample: { orderNumber: "AQ-1024", shopName: "Kisan Kendra", amount: 1200, number: "PAY-0042", method: "UPI" } },
  "payment.refunded": { category: "payments", vars: [...ORDER_VARS, "amount", "number", "method"], sample: { orderNumber: "AQ-1024", shopName: "Kisan Kendra", amount: 300, number: "RFD-0007", method: "UPI" } },

  "khata.reminder": {
    category: "khata",
    vars: ["name", "shopName", "amount", "overdueAmount", "overdueSince", "dueDate", "note"],
    sample: { name: "Ramesh Patil", shopName: "Kisan Kendra", amount: 5400, overdueAmount: 2000, overdueSince: "2026-11-20", dueDate: "2026-12-30", note: "" },
  },

  "assignment.new": { category: "delivery", vars: [...ORDER_VARS, "city", "amount"], sample: { orderNumber: "AQ-1024", shopName: "Kisan Kendra", city: "Nashik", amount: 2450 } },
  "assignment.cancelled": { category: "delivery", vars: [...ORDER_VARS, "reason"], sample: { orderNumber: "AQ-1024", shopName: "Kisan Kendra", reason: "reassigned" } },
  "assignment.accepted": { category: "delivery", vars: ["orderNumber", "partnerName"], sample: { orderNumber: "AQ-1024", partnerName: "Suresh" } },
  "assignment.rejected": { category: "delivery", vars: ["orderNumber", "partnerName", "reason"], sample: { orderNumber: "AQ-1024", partnerName: "Suresh", reason: "Vehicle not available" } },
  "delivery.otp": { category: "delivery", sensitive: true, vars: ["code", "orderNumber"], sample: { code: "4829", orderNumber: "AQ-1024" } },
  "delivery.status": { category: "delivery", vars: ["orderNumber", "reason"], sample: { orderNumber: "AQ-1024", reason: "CUSTOMER_UNAVAILABLE" } },
  "delivery.failed": { category: "delivery", vars: ["orderNumber", "partnerName", "reason"], sample: { orderNumber: "AQ-1024", partnerName: "Suresh", reason: "WRONG_ADDRESS" } },

  "stock.expiring": { category: "general", vars: ["count", "days", "products"], sample: { count: 3, days: 15, products: "Imidacloprid 250 ml, Cotton Seed 450 g" } },
  "stock.expired": { category: "general", vars: ["count", "products"], sample: { count: 2, products: "Imidacloprid 250 ml" } },
  "platform.announcement": { category: "general", vars: ["title", "message"], sample: { title: "Kharif season sale", message: "New stock of seeds has arrived." } },
  "shop.status": { category: "general", vars: ["shopName", "status", "reason"], sample: { shopName: "Kisan Kendra", status: "suspended", reason: "KYC documents pending" } },
  "complaint.new": { category: "general", vars: ["number", "subject", "customerName"], sample: { number: "CMP-00012", subject: "Wrong pack delivered", customerName: "Ramesh Patil" } },
  "complaint.reply": { category: "general", vars: ["number", "subject"], sample: { number: "CMP-00012", subject: "Wrong pack delivered" } },
  "complaint.status": { category: "general", vars: ["number", "subject", "status"], sample: { number: "CMP-00012", subject: "Wrong pack delivered", status: "RESOLVED" } },

  "review.new": { category: "orders", vars: ["productName", "customerName", "rating", "orderNumber"], sample: { productName: "IFFCO DAP 50 kg", customerName: "Ramesh Patil", rating: 4, orderNumber: "AQ-1024" } },
  "review.reply": { category: "orders", vars: ["productName", "shopName"], sample: { productName: "IFFCO DAP 50 kg", shopName: "Kisan Kendra" } },
  "review.hidden": { category: "orders", vars: ["productName", "reason"], sample: { productName: "IFFCO DAP 50 kg", reason: "ABUSIVE" } },
};

const ALL_EXTERNAL = ["EMAIL", "SMS", "WHATSAPP"];

export const TEMPLATES = {
  // ---------- stock (batch expiry) ----------
  "stock.expiring": {
    channels: ["IN_APP"],
    en: { title: "Batches expiring within {days} days: {count}", body: "{products}. Sell these first or return them to the supplier." },
    hi: { title: "{days} दिन में एक्सपायर होने वाले बैच: {count}", body: "{products}। इन्हें पहले बेचें या सप्लायर को लौटाएँ।" },
  },
  "stock.expired": {
    channels: ["IN_APP"],
    en: { title: "Expired batches: {count}", body: "{products}. Their sale is blocked. Remove them from the shelf and from stock." },
    hi: { title: "एक्सपायर हो चुके बैच: {count}", body: "{products}। इनकी बिक्री बंद है। इन्हें शेल्फ और स्टॉक से हटाएँ।" },
  },

  // ---------- suraksha ----------
  "auth.otp": {
    channels: ALL_EXTERNAL, // login abhi email se; SMS / WhatsApp OTP aaye to template taiyaar
    en: { title: "{code} is your AgriQuick login OTP", body: "Your login OTP is {code}. It expires in {minutes} minutes. Do not share it with anyone. AgriQuick will never ask for your OTP.", sms: "{code} is your AgriQuick OTP. Valid for {minutes} min. Do not share it with anyone." },
    hi: { title: "{code} आपका AgriQuick लॉगिन OTP है", body: "आपका लॉगिन OTP {code} है। यह {minutes} मिनट में समाप्त हो जाएगा। इसे किसी के साथ साझा न करें। AgriQuick कभी आपका OTP नहीं माँगता।", sms: "{code} आपका AgriQuick OTP है। {minutes} मिनट तक मान्य। किसी को न बताएँ।" },
  },

  // ---------- orders ----------
  "order.placed": {
    channels: ["IN_APP", "EMAIL"],
    en: { title: "New order #{orderNumber}", body: "{customerName} placed an order of {amount} ({items} items). Confirm it soon." },
    hi: { title: "नया ऑर्डर #{orderNumber}", body: "{customerName} ने {amount} का ऑर्डर दिया ({items} सामान)। जल्दी पुष्टि करें।" },
  },
  "order.status.CONFIRMED": {
    channels: ["IN_APP", "EMAIL", "SMS"],
    en: { title: "Order #{orderNumber} confirmed", body: "{shopName} has confirmed your order. We will tell you when it is ready." },
    hi: { title: "ऑर्डर #{orderNumber} की पुष्टि हुई", body: "{shopName} ने आपका ऑर्डर पक्का कर दिया है। तैयार होने पर हम बताएँगे।" },
  },
  "order.status.READY": {
    channels: ["IN_APP", "SMS"],
    en: { title: "Order #{orderNumber} is ready for pickup", body: "Please collect it from {shopName}." },
    hi: { title: "ऑर्डर #{orderNumber} लेने के लिए तैयार है", body: "कृपया {shopName} से ले जाएँ।" },
  },
  "order.status.OUT_FOR_DELIVERY": {
    channels: ["IN_APP", "SMS"],
    en: { title: "Order #{orderNumber} is out for delivery", body: "{shopName} has sent your order." },
    hi: { title: "ऑर्डर #{orderNumber} डिलीवरी के लिए निकला", body: "{shopName} ने आपका ऑर्डर भेज दिया है।" },
  },
  "order.status.DELIVERED": {
    channels: ["IN_APP", "EMAIL"],
    en: { title: "Order #{orderNumber} completed", body: "Thank you for shopping at {shopName}." },
    hi: { title: "ऑर्डर #{orderNumber} पूरा हुआ", body: "{shopName} से खरीदने के लिए धन्यवाद।" },
  },
  "order.status.CANCELLED": {
    channels: ["IN_APP", "EMAIL", "SMS"],
    en: { title: "Order #{orderNumber} cancelled", body: "{shopName} cancelled your order.\nReason: {reason}" },
    hi: { title: "ऑर्डर #{orderNumber} रद्द हुआ", body: "{shopName} ने आपका ऑर्डर रद्द किया।\nकारण: {reason}" },
  },
  "order.cancelled": {
    channels: ["IN_APP"],
    en: { title: "{customerName} cancelled order #{orderNumber}", body: "Reason: {reason}" },
    hi: { title: "{customerName} ने ऑर्डर #{orderNumber} रद्द किया", body: "कारण: {reason}" },
  },

  // ---------- payments ----------
  "payment.received": {
    channels: ["IN_APP", "EMAIL", "SMS"],
    en: { title: "Payment of {amount} received", body: "{shopName} received {amount} by {method} for order #{orderNumber}. Receipt {number}." },
    hi: { title: "{amount} का भुगतान मिला", body: "{shopName} को ऑर्डर #{orderNumber} के लिए {method} से {amount} मिले। रसीद {number}।" },
  },
  "payment.refunded": {
    channels: ["IN_APP", "EMAIL", "SMS"],
    en: { title: "Refund of {amount} for order #{orderNumber}", body: "{shopName} refunded {amount} by {method}. Reference {number}." },
    hi: { title: "ऑर्डर #{orderNumber} का {amount} वापस", body: "{shopName} ने {method} से {amount} वापस किए। संदर्भ {number}।" },
  },

  // ---------- khata (udhar reminder: in-app yahan se, WhatsApp / SMS / email shop ki reminder settings se) ----------
  "khata.reminder.overdue": {
    channels: ["IN_APP", ...ALL_EXTERNAL],
    en: { title: "{shopName}: payment reminder", body: "Namaste {name},\nYour khata at {shopName} has {amount} due, of which {overdueAmount} is overdue since {overdueSince}.\nPlease pay at the shop or by UPI. Thank you.\n{note}\n- {shopName}" },
    hi: { title: "{shopName}: खाते का बाकी", body: "नमस्ते {name},\n{shopName} में आपके खाते में {amount} बाकी है, जिसमें {overdueAmount} {overdueSince} से बाकी है।\nकृपया दुकान पर या UPI से चुकाएँ। धन्यवाद।\n{note}\n- {shopName}" },
  },
  "khata.reminder.due": {
    channels: ["IN_APP", ...ALL_EXTERNAL],
    en: { title: "{shopName}: payment reminder", body: "Namaste {name},\nYour khata at {shopName} has {amount} due by {dueDate}.\nPlease pay at the shop or by UPI. Thank you.\n{note}\n- {shopName}" },
    hi: { title: "{shopName}: खाते का बाकी", body: "नमस्ते {name},\n{shopName} में आपके खाते में {amount} बाकी है, चुकाने की तारीख {dueDate}।\nकृपया दुकान पर या UPI से चुकाएँ। धन्यवाद।\n{note}\n- {shopName}" },
  },
  "khata.reminder.outstanding": {
    channels: ["IN_APP", ...ALL_EXTERNAL],
    en: { title: "{shopName}: payment reminder", body: "Namaste {name},\nYour khata at {shopName} has {amount} due.\nPlease pay at the shop or by UPI. Thank you.\n{note}\n- {shopName}" },
    hi: { title: "{shopName}: खाते का बाकी", body: "नमस्ते {name},\n{shopName} में आपके खाते में {amount} बाकी है।\nकृपया दुकान पर या UPI से चुकाएँ। धन्यवाद।\n{note}\n- {shopName}" },
  },

  // ---------- delivery ----------
  "assignment.new": {
    channels: ["IN_APP", "SMS"],
    en: { title: "New delivery: order #{orderNumber}", body: "{shopName} · {city}. Open My deliveries to accept or reject." },
    hi: { title: "नई डिलीवरी: ऑर्डर #{orderNumber}", body: "{shopName} · {city}. मंज़ूर या मना करने के लिए मेरी डिलीवरी खोलें।" },
  },
  "assignment.cancelled": {
    channels: ["IN_APP"],
    en: { title: "Order #{orderNumber} is no longer yours", body: "Because {reason}." },
    hi: { title: "ऑर्डर #{orderNumber} अब आपके पास नहीं", body: "क्योंकि {reason}।" },
  },
  "assignment.accepted": {
    channels: ["IN_APP"],
    en: { title: "{partnerName} accepted order #{orderNumber}", body: "The delivery will start once the order is ready." },
    hi: { title: "{partnerName} ने ऑर्डर #{orderNumber} मंज़ूर किया", body: "ऑर्डर तैयार होते ही डिलीवरी शुरू होगी।" },
  },
  "assignment.rejected": {
    channels: ["IN_APP"],
    en: { title: "{partnerName} rejected order #{orderNumber}", body: "Reason: {reason}. Assign another partner." },
    hi: { title: "{partnerName} ने ऑर्डर #{orderNumber} मना किया", body: "कारण: {reason}. किसी और पार्टनर को दें।" },
  },
  "delivery.otp": {
    channels: ALL_EXTERNAL,
    en: { title: "{code} is your AgriQuick delivery OTP", body: "Your delivery OTP for order #{orderNumber} is {code}. Tell it to the delivery partner only after you receive your goods. AgriQuick will never ask for it on a call.", sms: "{code} is your AgriQuick delivery OTP for order {orderNumber}. Share it with the delivery partner only after you receive the goods." },
    hi: { title: "{code} आपका AgriQuick डिलीवरी OTP है", body: "ऑर्डर #{orderNumber} का डिलीवरी OTP {code} है। सामान मिलने के बाद ही डिलीवरी पार्टनर को बताएँ। AgriQuick कभी फ़ोन पर यह नहीं माँगता।", sms: "{code} आपका AgriQuick डिलीवरी OTP है (ऑर्डर {orderNumber})। सामान मिलने के बाद ही डिलीवरी पार्टनर को बताएँ।" },
  },
  "delivery.status.ACCEPTED": {
    channels: ["IN_APP"],
    en: { title: "Order #{orderNumber}: delivery partner assigned", body: "Your order will be on its way once it is packed." },
    hi: { title: "ऑर्डर #{orderNumber}: डिलीवरी पार्टनर तय", body: "पैक होते ही आपका ऑर्डर निकलेगा।" },
  },
  "delivery.status.PICKED_UP": {
    channels: ["IN_APP", "SMS"],
    en: { title: "Order #{orderNumber} picked up", body: "Track it live. Your delivery OTP is on the tracking page; share it only after you get the goods.", sms: "AgriQuick: Your order {orderNumber} is on the way. Open the app to see your delivery OTP; share it only after you receive the goods." },
    hi: { title: "ऑर्डर #{orderNumber} उठाया गया", body: "लाइव ट्रैक करें। डिलीवरी OTP ट्रैकिंग पेज पर है; सामान मिलने के बाद ही बताएँ।", sms: "AgriQuick: आपका ऑर्डर {orderNumber} रास्ते में है। डिलीवरी OTP ऐप में देखें; सामान मिलने के बाद ही बताएँ।" },
  },
  "delivery.status.IN_TRANSIT": {
    channels: ["IN_APP"],
    en: { title: "Order #{orderNumber} is on the way", body: "Track your delivery on the map." },
    hi: { title: "ऑर्डर #{orderNumber} रास्ते में है", body: "नक्शे पर अपनी डिलीवरी देखें।" },
  },
  "delivery.status.ARRIVING": {
    channels: ["IN_APP", "SMS"],
    en: { title: "Order #{orderNumber} is arriving soon", body: "Please keep your phone handy." },
    hi: { title: "ऑर्डर #{orderNumber} जल्द पहुँचेगा", body: "कृपया फ़ोन पास रखें।" },
  },
  "delivery.status.DELIVERED": {
    channels: ["IN_APP", "SMS"],
    en: { title: "Order #{orderNumber} delivered", body: "Thank you for shopping with us." },
    hi: { title: "ऑर्डर #{orderNumber} पहुँचा दिया गया", body: "हमसे खरीदने के लिए धन्यवाद।" },
  },
  "delivery.status.FAILED": {
    channels: ["IN_APP", "SMS"],
    en: { title: "Order #{orderNumber} could not be delivered", body: "Reason: {reason}. The shop will contact you." },
    hi: { title: "ऑर्डर #{orderNumber} नहीं पहुँच पाया", body: "कारण: {reason}. दुकान आपसे संपर्क करेगी।" },
  },
  // ---------- platform / support ----------
  "platform.announcement": {
    channels: ["IN_APP"],
    en: { title: "{title}", body: "{message}" },
    hi: { title: "{title}", body: "{message}" },
  },
  "shop.status": {
    channels: ["IN_APP", "EMAIL"],
    en: { title: "{shopName} is now {status}", body: "Reason: {reason}\nContact AgriQuick support for help." },
    hi: { title: "{shopName} अब {status} है", body: "कारण: {reason}\nमदद के लिए AgriQuick सहायता से संपर्क करें।" },
  },
  "complaint.new": {
    channels: ["IN_APP"],
    en: { title: "New complaint {number}", body: "{customerName}: {subject}" },
    hi: { title: "नई शिकायत {number}", body: "{customerName}: {subject}" },
  },
  "complaint.reply": {
    channels: ["IN_APP", "EMAIL"],
    en: { title: "Reply on your complaint {number}", body: "{subject}" },
    hi: { title: "आपकी शिकायत {number} पर जवाब", body: "{subject}" },
  },
  "complaint.status": {
    channels: ["IN_APP"],
    en: { title: "Complaint {number}: {status}", body: "{subject}" },
    hi: { title: "शिकायत {number}: {status}", body: "{subject}" },
  },

  // ---------- reviews ----------
  "review.new": {
    channels: ["IN_APP"],
    en: { title: "New {rating}★ review: {productName}", body: "{customerName} reviewed order #{orderNumber}. Reply from Reviews." },
    hi: { title: "नया {rating}★ रिव्यू: {productName}", body: "{customerName} ने ऑर्डर #{orderNumber} का रिव्यू लिखा। रिव्यू में जवाब दें।" },
  },
  "review.reply": {
    channels: ["IN_APP", "EMAIL"],
    en: { title: "{shopName} replied to your review", body: "Your review of {productName} has a reply." },
    hi: { title: "{shopName} ने आपके रिव्यू का जवाब दिया", body: "{productName} के आपके रिव्यू पर जवाब आया है।" },
  },
  "review.hidden": {
    channels: ["IN_APP", "EMAIL"],
    en: { title: "Your review of {productName} was hidden", body: "Reason: {reason}. You can edit it or contact support." },
    hi: { title: "{productName} का आपका रिव्यू छिपाया गया", body: "कारण: {reason}. आप इसे बदल सकते हैं या सहायता से संपर्क करें।" },
  },

  "delivery.failed": {
    channels: ["IN_APP"],
    en: { title: "Delivery failed: order #{orderNumber}", body: "{partnerName}: {reason}. The goods are coming back; assign the order again." },
    hi: { title: "डिलीवरी नहीं हुई: ऑर्डर #{orderNumber}", body: "{partnerName}: {reason}. सामान वापस आ रहा है; ऑर्डर फिर से दें।" },
  },
};

/** Jaani hui wajah (code) ka anuvaad; baaki (likhi hui) waise hi */
export const REASONS = {
  en: {
    reassigned: "it was given to another partner",
    removed: "the shop took it back",
    order_cancelled: "the order was cancelled",
    CUSTOMER_UNAVAILABLE: "customer not available",
    WRONG_ADDRESS: "address not found",
    REFUSED: "customer refused the order",
    PAYMENT_ISSUE: "payment problem",
    VEHICLE_BREAKDOWN: "vehicle broke down",
    WEATHER: "bad weather or road blocked",
    OTHER: "other reason",
    ABUSIVE: "abusive or offensive language",
    SPAM: "spam or advertising",
    IRRELEVANT: "not about the product",
    PERSONAL_INFO: "contains personal information",
  },
  hi: {
    reassigned: "यह किसी और पार्टनर को दिया गया",
    removed: "दुकान ने वापस लिया",
    order_cancelled: "ऑर्डर रद्द हुआ",
    CUSTOMER_UNAVAILABLE: "ग्राहक नहीं मिले",
    WRONG_ADDRESS: "पता नहीं मिला",
    REFUSED: "ग्राहक ने ऑर्डर लेने से मना किया",
    PAYMENT_ISSUE: "भुगतान की समस्या",
    VEHICLE_BREAKDOWN: "गाड़ी खराब हो गई",
    WEATHER: "खराब मौसम या रास्ता बंद",
    OTHER: "अन्य कारण",
    ABUSIVE: "अपमानजनक या गलत भाषा",
    SPAM: "स्पैम या विज्ञापन",
    IRRELEVANT: "सामान के बारे में नहीं",
    PERSONAL_INFO: "निजी जानकारी है",
  },
};

/** Payment ka tareeka ({method}) */
export const METHODS = {
  en: { CASH: "cash", UPI: "UPI", CARD: "card", ONLINE: "online payment", BANK_TRANSFER: "bank transfer", UDHAAR: "khata" },
  hi: { CASH: "नकद", UPI: "UPI", CARD: "कार्ड", ONLINE: "ऑनलाइन", BANK_TRANSFER: "बैंक ट्रांसफ़र", UDHAAR: "खाता" },
};

/** Paise / taarikh wale variables (bhasha ke hisaab se likhe jaate hain) */
export const MONEY_VARS = ["amount", "overdueAmount"];
export const DATE_VARS = ["dueDate", "overdueSince"];

/** Template key -> event (delivery.status.ARRIVING -> delivery.status) */
export const eventOf = (key) => {
  if (EVENTS[key]) return key;
  const base = key.slice(0, key.lastIndexOf("."));
  return EVENTS[base] ? base : null;
};
