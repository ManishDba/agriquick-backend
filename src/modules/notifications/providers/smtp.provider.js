// Email: app ka wahi mailer (core/mailer.js; EMAIL_TRANSPORT = smtp / gmail-api / brevo). Text + saaf HTML (AgriQuick ke rang).
import { sendMail, verifyMailer, mailerConfigured } from "../../../core/mailer.js";

const GREEN = "#176B3A"; // design system (email clients CSS variables nahi samajhte)
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** highlight (jaise OTP) bade akshar mein; link ho to button */
export const emailHtml = ({ message, highlight, link }) => {
  const paragraphs = String(message)
    .split("\n")
    .filter(Boolean)
    .map((line) => `<p style="color:#3E4941;margin:0 0 8px">${escapeHtml(line)}</p>`)
    .join("");
  return `
    <div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;padding:24px;border:1px solid #BDCABE;border-radius:16px;background:#FFFFFF">
      <h2 style="color:${GREEN};margin:0 0 12px">AgriQuick</h2>
      ${highlight ? `<p style="font-family:'Courier New',monospace;font-size:32px;font-weight:bold;letter-spacing:8px;color:#141E17;margin:8px 0 16px">${escapeHtml(highlight)}</p>` : ""}
      ${paragraphs}
      ${link ? `<p style="margin:16px 0 0"><a href="${escapeHtml(link)}" style="display:inline-block;padding:10px 18px;border-radius:999px;background:${GREEN};color:#FFFFFF;text-decoration:none;font-weight:bold">Open AgriQuick</a></p>` : ""}
    </div>`;
};

export default {
  name: "smtp",
  // Chuna hua EMAIL_TRANSPORT (smtp / gmail-api / brevo) taiyaar ho
  isAvailable: () => mailerConfigured(),
  send: async ({ to, subject, message, highlight, link }) => {
    const text = link ? `${message}\n\n${link}` : message;
    const info = await sendMail({ to, subject, text, html: emailHtml({ message, highlight, link }) });
    return { status: "SENT", providerMessageId: info?.messageId || null };
  },
  /** .env ka SMTP login sahi? (email bheje bina) */
  test: async () => {
    await verifyMailer();
    return { ok: true };
  },
};
