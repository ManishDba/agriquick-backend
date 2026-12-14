// Development: sandesh bheje bina sirf server log mein (asli SMS / WhatsApp / email nahi).
import crypto from "node:crypto";

export default {
  name: "console",
  isAvailable: () => true,
  send: async ({ channel, to, message }) => {
    console.log(`[reminder:${channel}] (console) -> ${to}\n${message}`);
    return { status: "SENT", providerMessageId: `console-${crypto.randomBytes(6).toString("hex")}` };
  },
};
