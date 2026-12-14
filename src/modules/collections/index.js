import router from "./routes/collections.routes.js";
import { ReminderSetting, Reminder } from "./models/index.js";
import { runReminderSweep, applyReminderStatus } from "./services/reminder.service.js";
import { onProviderStatus } from "../notifications/index.js";
import { sweepMinutes } from "./config/collections.options.js";

// Payment history + due reminders: /api/collections
// History = payments + khata ko padh kar (koi naya payment / ledger record nahi).
// Reminders: WhatsApp / SMS / Email (.env providers), apne aap scheduler (REMINDER_AUTO=off se band).
// Band: FEATURE_COLLECTIONS=false
export { ReminderSetting, Reminder, runReminderSweep };

// Twilio ki delivery report (notifications ka webhook) -> reminder ki haalat bhi
onProviderStatus(applyReminderStatus);

let timer = null;

export default {
  name: "collections",
  basePath: "collections",
  router,
  alwaysEnabled: false,
  /** Server chalu hone par: har N minute reminder sweep (pehla N minute baad) */
  start: () => {
    if (timer || (process.env.REMINDER_AUTO || "").toLowerCase() === "off") return;
    timer = setInterval(() => {
      runReminderSweep().catch((err) => console.error("[reminders] sweep failed:", err.message));
    }, sweepMinutes() * 60_000);
    timer.unref();
  },
};
