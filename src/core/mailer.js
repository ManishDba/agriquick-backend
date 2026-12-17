import nodemailer from "nodemailer";

// Poore app ke liye ek hi email bhejne ka raasta (koi bhi module use kar sakta hai).
// EMAIL_TRANSPORT tay karta hai email kaise jaaye (registry - naya transport = TRANSPORTS mein ek entry):
//   smtp      (default) Gmail / koi bhi SMTP: EMAIL + EMAIL_PASSWORD (+ EMAIL_HOST / EMAIL_PORT)
//   gmail-api Gmail HTTPS API (OAuth): EMAIL + GMAIL_CLIENT_ID + GMAIL_CLIENT_SECRET + GMAIL_REFRESH_TOKEN
//   brevo     Brevo HTTPS API: BREVO_API_KEY + EMAIL (Brevo mein verified sender)
// Render free plan SMTP ports (25/465/587) band rakhta hai -> wahan gmail-api ya brevo (HTTPS) use karo.

const TIMEOUT_MS = 15_000;
const fromName = () => process.env.EMAIL_FROM_NAME || "AgriQuick";
const fromEmail = () => process.env.EMAIL_FROM || process.env.EMAIL;

/** HTTPS call; galti par saaf message (secret kabhi message mein nahi) */
const callApi = async (label, url, options) => {
  const res = await fetch(url, { ...options, signal: AbortSignal.timeout(TIMEOUT_MS) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const reason = body?.error?.message || body?.error_description || body?.message || body?.error || res.statusText;
    throw Object.assign(new Error(`${label} failed (${res.status}): ${reason}`), { code: "EMAIL_API_ERROR", status: res.status });
  }
  return body;
};

// ---------- MIME (Gmail API ke liye): text + html, UTF-8 (Hindi subject / body) ----------
const b64 = (s) => Buffer.from(String(s), "utf8").toString("base64");
const wrap76 = (s) => s.replace(/.{1,76}/g, "$&\r\n").trimEnd();
const encodeHeader = (s) => (/^[\x20-\x7E]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);
const buildMime = ({ to, subject, text, html }) => {
  const boundary = `aq_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
  const part = (type, content) => [`--${boundary}`, `Content-Type: ${type}; charset=UTF-8`, "Content-Transfer-Encoding: base64", "", wrap76(b64(content))].join("\r\n");
  return [
    `From: ${encodeHeader(fromName())} <${fromEmail()}>`,
    `To: ${to}`,
    `Subject: ${encodeHeader(subject || "")}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    part("text/plain", text || ""),
    part("text/html", html || `<pre>${String(text || "").replace(/[&<>]/g, (c) => `&#${c.charCodeAt(0)};`)}</pre>`),
    `--${boundary}--`,
  ].join("\r\n");
};

// ---------- smtp ----------
let smtpTransport;
const smtp = () => {
  if (smtpTransport) return smtpTransport;
  const user = process.env.EMAIL;
  // Gmail App Password "abcd efgh ijkl mnop" format mein aata hai: spaces hatao
  const pass = (process.env.EMAIL_PASSWORD || "").replace(/\s+/g, "");
  if (!user || !pass) throw new Error("EMAIL / EMAIL_PASSWORD .env mein set nahi hain");
  const options = process.env.EMAIL_HOST
    ? { host: process.env.EMAIL_HOST, port: Number(process.env.EMAIL_PORT || 465), secure: Number(process.env.EMAIL_PORT || 465) === 465 }
    : { service: "gmail" };
  // Timeout: SMTP port band ho (jaise Render free) to request latki na rahe, jaldi saaf galti mile
  smtpTransport = nodemailer.createTransport({ ...options, auth: { user, pass }, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: TIMEOUT_MS });
  return smtpTransport;
};

// ---------- gmail-api (OAuth refresh token -> access token, cache) ----------
let gmailToken = { value: null, expiresAt: 0 };
const gmailAccessToken = async () => {
  if (gmailToken.value && Date.now() < gmailToken.expiresAt - 60_000) return gmailToken.value;
  const body = await callApi("Gmail token refresh", "https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.GMAIL_CLIENT_ID || "",
      client_secret: process.env.GMAIL_CLIENT_SECRET || "",
      refresh_token: process.env.GMAIL_REFRESH_TOKEN || "",
      grant_type: "refresh_token",
    }),
  });
  gmailToken = { value: body.access_token, expiresAt: Date.now() + (Number(body.expires_in) || 3600) * 1000 };
  return gmailToken.value;
};

const TRANSPORTS = {
  smtp: {
    required: ["EMAIL", "EMAIL_PASSWORD"],
    send: async (mail) => {
      const info = await smtp().sendMail({ from: `"${fromName()}" <${fromEmail()}>`, ...mail });
      return { messageId: info?.messageId || null };
    },
    verify: () => smtp().verify(),
  },
  "gmail-api": {
    required: ["EMAIL", "GMAIL_CLIENT_ID", "GMAIL_CLIENT_SECRET", "GMAIL_REFRESH_TOKEN"],
    send: async (mail) => {
      const raw = Buffer.from(buildMime(mail), "utf8").toString("base64url");
      const body = await callApi("Gmail send", "https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
        method: "POST",
        headers: { Authorization: `Bearer ${await gmailAccessToken()}`, "Content-Type": "application/json" },
        body: JSON.stringify({ raw }),
      });
      return { messageId: body.id || null };
    },
    verify: () => gmailAccessToken(),
  },
  brevo: {
    required: ["EMAIL", "BREVO_API_KEY"],
    send: async ({ to, subject, text, html }) => {
      const body = await callApi("Brevo send", "https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: { "api-key": process.env.BREVO_API_KEY, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ sender: { name: fromName(), email: fromEmail() }, to: [{ email: to }], subject, textContent: text, ...(html && { htmlContent: html }) }),
      });
      return { messageId: body.messageId || null };
    },
    verify: () => callApi("Brevo account", "https://api.brevo.com/v3/account", { headers: { "api-key": process.env.BREVO_API_KEY, Accept: "application/json" } }),
  },
};

export const EMAIL_TRANSPORTS = Object.keys(TRANSPORTS);
export const emailTransportName = () => (process.env.EMAIL_TRANSPORT || "smtp").toLowerCase();
const transport = () => {
  const t = TRANSPORTS[emailTransportName()];
  if (!t) throw new Error(`EMAIL_TRANSPORT "${emailTransportName()}" unknown (use: ${EMAIL_TRANSPORTS.join(", ")})`);
  return t;
};

/** Chune hue transport ki kaunsi env values gayab hain ([] = taiyaar) */
export const missingMailerEnv = () => {
  const t = TRANSPORTS[emailTransportName()];
  return t ? t.required.filter((key) => !process.env[key]) : ["EMAIL_TRANSPORT"];
};
export const mailerConfigured = () => missingMailerEnv().length === 0;

/** { to, subject, text, html } -> { messageId } */
export const sendMail = (mail) => transport().send(mail);

// Login / API key sahi hai ya nahi (email bheje bina)
export const verifyMailer = () => transport().verify();

/**
 * Alag SMTP (jaise kisi shop ka apna, DB mein encrypted): .env wala transporter nahi chhoota.
 * { host, port, secure, user, password, fromEmail, fromName } -> { sendMail, verify }
 */
export const createMailer = ({ host, port, secure, user, password, fromEmail: from, fromName: name }) => {
  const smtpPort = Number(port) || 465;
  const t = nodemailer.createTransport({
    host,
    port: smtpPort,
    secure: typeof secure === "boolean" ? secure : smtpPort === 465,
    auth: { user, pass: String(password || "").replace(/\s+/g, "") },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });
  return {
    sendMail: ({ to, subject, text, html }) => t.sendMail({ from: `"${name || "AgriQuick"}" <${from || user}>`, to, subject, text, html }),
    verify: () => t.verify(),
  };
};
