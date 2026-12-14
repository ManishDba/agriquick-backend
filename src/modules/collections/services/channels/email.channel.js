// Email: app ka wahi mailer (core/mailer.js, .env EMAIL / EMAIL_PASSWORD) jo OTP bhejta hai.
import { sendMail } from "../../../../core/mailer.js";

export default {
  name: "smtp",
  isAvailable: () => Boolean(process.env.EMAIL && process.env.EMAIL_PASSWORD),
  send: async ({ to, subject, message }) => {
    const info = await sendMail({ to, subject, text: message });
    return { status: "SENT", providerMessageId: info?.messageId || null };
  },
};
