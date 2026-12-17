// Chuna hua email transport (EMAIL_TRANSPORT) sahi chal raha hai? Ek asli test email bhejo.
//   npm run email:test -- --to=you@example.com
//   Production values se: node --env-file=.env.production.local src/scripts/email-test.js --to=you@example.com
import "dotenv/config";
import { sendMail, verifyMailer, missingMailerEnv, emailTransportName } from "../core/mailer.js";

const to = process.argv.find((a) => a.startsWith("--to="))?.split("=")[1] || process.env.EMAIL;
const name = emailTransportName();
const missing = missingMailerEnv();
if (missing.length) {
  console.error(`EMAIL_TRANSPORT=${name}: ye values gayab hain: ${missing.join(", ")}`);
  process.exit(1);
}

try {
  await verifyMailer();
  console.log(`[${name}] login / key sahi`);
  const info = await sendMail({ to, subject: "AgriQuick test email / परीक्षण ईमेल", text: `AgriQuick se test email (${name}). Ye mila to email sahi chal raha hai.` });
  console.log(`[${name}] test email bheja: ${to} (id ${info.messageId || "-"})`);
} catch (error) {
  console.error(`[${name}] fail: ${error.message}`);
  process.exitCode = 1; // process.exit() nahi: Windows par khuli fetch handle ke saath crash
}
