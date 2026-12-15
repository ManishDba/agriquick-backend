import nodemailer from "nodemailer";

// Poore app ke liye ek hi email transporter (koi bhi module use kar sakta hai).
// Default: Gmail (EMAIL + App Password). Doosra SMTP ho to EMAIL_HOST/EMAIL_PORT set karo.

let transporter;

const getTransporter = () => {
  if (transporter) return transporter;

  const user = process.env.EMAIL;
  // Gmail App Password "abcd efgh ijkl mnop" format mein aata hai: spaces hatao
  const pass = (process.env.EMAIL_PASSWORD || "").replace(/\s+/g, "");
  if (!user || !pass) throw new Error("EMAIL / EMAIL_PASSWORD .env mein set nahi hain");

  const options = process.env.EMAIL_HOST
    ? {
        host: process.env.EMAIL_HOST,
        port: Number(process.env.EMAIL_PORT || 465),
        secure: Number(process.env.EMAIL_PORT || 465) === 465,
      }
    : { service: "gmail" };

  transporter = nodemailer.createTransport({ ...options, auth: { user, pass } });
  return transporter;
};

export const sendMail = ({ to, subject, text, html }) =>
  getTransporter().sendMail({
    from: `"${process.env.EMAIL_FROM_NAME || "AgriQuick"}" <${process.env.EMAIL}>`,
    to,
    subject,
    text,
    html,
  });

// SMTP login sahi hai ya nahi (email bheje bina)
export const verifyMailer = () => getTransporter().verify();

/**
 * Alag SMTP (jaise kisi shop ka apna, DB mein encrypted): .env wala transporter nahi chhoota.
 * { host, port, secure, user, password, fromEmail, fromName } -> { sendMail, verify }
 */
export const createMailer = ({ host, port, secure, user, password, fromEmail, fromName }) => {
  const smtpPort = Number(port) || 465;
  const transport = nodemailer.createTransport({
    host,
    port: smtpPort,
    secure: typeof secure === "boolean" ? secure : smtpPort === 465,
    auth: { user, pass: String(password || "").replace(/\s+/g, "") },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });
  return {
    sendMail: ({ to, subject, text, html }) => transport.sendMail({ from: `"${fromName || "AgriQuick"}" <${fromEmail || user}>`, to, subject, text, html }),
    verify: () => transport.verify(),
  };
};
