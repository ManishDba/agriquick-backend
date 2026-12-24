import router from "./routes/notification.routes.js";
import { Notification, NotificationDelivery, NotificationTemplate, NotificationPreference } from "./models/index.js";
import { sendNotification, notify, notifyShopUsers, usersWithPermission } from "./services/notification.service.js";
import { renderTemplate, pickLocale } from "./services/template.service.js";
import { userChannels, isAllowed } from "./services/preference.service.js";
import { runRetrySweep, sendOtpMessage, onProviderStatus, handleTwilioCallback } from "./services/dispatch.service.js";
import { getChannelProvider, channelAvailability, registerProvider } from "./providers/index.js";
import { registerOtpProvider, describeOtpProviders } from "./providers/otp.catalog.js";
import { registerOrderNotifications } from "./integrations/orders.js";
import { registerPaymentNotifications } from "./integrations/payments.js";
import { registerStockNotifications } from "./integrations/stock.js";
import { registerShopNotifications } from "./integrations/shops.js";
import { retryEnabled, retrySweepSeconds } from "./config/notification.options.js";

// Notification Management: /api/notifications
//   Raaste: IN_APP (bell + notification center), EMAIL, SMS, WHATSAPP (providers .env se: smtp / twilio / console)
//   Doosre modules: sendNotification({ event, variant, userId, data, link, dedupeKey }, { transaction })
//                   ya purana notify(userId, { type, data, link, dedupeKey }, { transaction })
//   Templates (code default + admin ka badla), user ki pasand (shreni x raasta), itihaas, read/unread,
//   bahar ke sandesh outbox se (dohraav nahi, fail -> retry), login OTP: sendOtpMessage.
// Orders (naya / status) aur payments (paisa mila / wapas) ki suchna yahin se (integrations/).
registerOrderNotifications();
registerPaymentNotifications();
registerShopNotifications();
registerStockNotifications();

export {
  Notification,
  NotificationDelivery,
  NotificationTemplate,
  NotificationPreference,
  sendNotification,
  notify,
  notifyShopUsers,
  usersWithPermission,
  renderTemplate,
  pickLocale,
  userChannels,
  isAllowed,
  runRetrySweep,
  sendOtpMessage,
  onProviderStatus,
  handleTwilioCallback,
  getChannelProvider,
  channelAvailability,
  registerProvider,
  registerOtpProvider,
  describeOtpProviders,
};

let timer = null;

export default {
  name: "notifications",
  basePath: "notifications",
  router,
  alwaysEnabled: true, // suchna dena kabhi band nahi (dikhana frontend flag se)
  /** Server chalu: fail hue bahar ke sandesh har N second dobara (NOTIFY_RETRY=off se band) */
  start: () => {
    if (timer || !retryEnabled()) return;
    const sweep = () => runRetrySweep().catch((err) => console.error("[notify] retry sweep failed:", err.message));
    timer = setInterval(sweep, retrySweepSeconds() * 1000);
    timer.unref();
  },
};
