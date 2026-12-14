// Development: sandesh bheje bina sirf server log mein (asli SMS / WhatsApp / email nahi). Production mein kabhi nahi.
import crypto from "node:crypto";

export default {
  name: "console",
  isAvailable: () => true,
  send: async ({ channel, to, message, subject }) => {
    if ((process.env.NOTIFY_CONSOLE_QUIET || "").toLowerCase() !== "true") {
      console.log(`[notify:${channel}] (console) -> ${to}${subject ? ` | ${subject}` : ""}\n${message}`);
    }
    return { status: "SENT", providerMessageId: `console-${crypto.randomBytes(6).toString("hex")}` };
  },
};
