import { sendMail } from "../../../core/mailer.js";

// Har OTP channel ka ek hi contract hai:
//   { name, userField, isValidIdentifier(value), normalize(value),
//     send({ to, code, expiresInSeconds, language }) }
// userField = User model ka kaunsa column is channel se match hota hai (sms/whatsapp -> "phone")

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// Design system ke rang (email clients CSS variables nahi samajhte)
const GREEN = "#176B3A";

const TEMPLATES = {
  en: {
    subject: (code) => `${code} is your AgriQuick login OTP`,
    intro: "Your login OTP is:",
    expiry: (m) => `This OTP expires in ${m} minutes.`,
    warning: "Do not share it with anyone. AgriQuick will never ask for your OTP.",
  },
  hi: {
    subject: (code) => `${code} आपका AgriQuick लॉगिन OTP है`,
    intro: "आपका लॉगिन OTP:",
    expiry: (m) => `यह OTP ${m} मिनट में समाप्त हो जाएगा।`,
    warning: "इसे किसी के साथ साझा न करें। AgriQuick कभी आपका OTP नहीं माँगता।",
  },
};

export default {
  name: "email",
  userField: "email",

  normalize: (value) => String(value || "").trim().toLowerCase(),

  isValidIdentifier: (value) =>
    typeof value === "string" &&
    value.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value),

  async send({ to, code, expiresInSeconds, language = "en" }) {
    const t = TEMPLATES[language] || TEMPLATES.en;
    const minutes = Math.round(expiresInSeconds / 60);
    const safeCode = escapeHtml(code);

    await sendMail({
      to,
      subject: t.subject(code),
      text: `${t.intro} ${code}\n${t.expiry(minutes)}\n${t.warning}`,
      html: `
        <div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;padding:24px;border:1px solid #BDCABE;border-radius:16px;background:#FFFFFF">
          <h2 style="color:${GREEN};margin:0 0 8px">AgriQuick</h2>
          <p style="color:#3E4941">${escapeHtml(t.intro)}</p>
          <p style="font-family:'Courier New',monospace;font-size:32px;font-weight:bold;letter-spacing:8px;color:#141E17;margin:16px 0">${safeCode}</p>
          <p style="color:#3E4941;font-size:14px">${escapeHtml(t.expiry(minutes))}<br/>${escapeHtml(t.warning)}</p>
        </div>`,
    });
  },
};
