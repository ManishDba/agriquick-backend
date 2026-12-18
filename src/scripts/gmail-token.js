// Gmail API (EMAIL_TRANSPORT=gmail-api) ke liye GMAIL_REFRESH_TOKEN banao - ek baar, apne computer par.
//   GMAIL_CLIENT_ID=... GMAIL_CLIENT_SECRET=... npm run email:gmail-token
// OAuth client "Desktop app" (koi bhi port chalta hai) ya "Web application" ho - Web wale mein
// Authorized redirect URI mein ye daalo: http://localhost:53682  (port badalna ho: GMAIL_REDIRECT_PORT)
// Browser mein usi Gmail se login karo jo EMAIL hai.
// Token sirf is terminal mein dikhta hai: Render ke Environment mein daalo, kahin commit mat karo.
import "dotenv/config";
import http from "node:http";

const clientId = process.env.GMAIL_CLIENT_ID;
const clientSecret = process.env.GMAIL_CLIENT_SECRET;
if (!clientId || !clientSecret) {
  console.error("GMAIL_CLIENT_ID aur GMAIL_CLIENT_SECRET chahiye (env mein ya command se pehle).");
  process.exit(1);
}

const SCOPE = "https://www.googleapis.com/auth/gmail.send"; // sirf bhejna - inbox padhne ki ijazat nahi
const PORT = Number(process.env.GMAIL_REDIRECT_PORT) || 53682;
const redirectUri = `http://localhost:${PORT}`;

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, redirectUri);
  const code = url.searchParams.get("code");
  if (!code) {
    res.end(url.searchParams.get("error") || "Waiting...");
    return;
  }
  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, grant_type: "authorization_code" }),
  });
  const body = await tokenRes.json();
  if (!body.refresh_token) {
    res.end("Refresh token nahi mila. Terminal dekhein.");
    console.error("Google ka jawab:", body.error_description || body.error || "refresh_token missing (myaccount.google.com/permissions se app hata kar dobara chalao)");
    server.close();
    process.exitCode = 1;
    return;
  }
  res.end("Ho gaya! Terminal mein GMAIL_REFRESH_TOKEN dekhein. Ye tab band kar sakte hain.");
  console.log(`\nGMAIL_REFRESH_TOKEN=${body.refresh_token}\n`);
  console.log("Ise Render > Environment mein daalo (EMAIL_TRANSPORT=gmail-api ke saath).");
  server.close();
});

server.listen(PORT, "localhost", () => {
  const auth = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  auth.search = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, response_type: "code", scope: SCOPE, access_type: "offline", prompt: "consent" });
  console.log("Ye link browser mein kholo aur apne Gmail (EMAIL) se allow karo:\n");
  console.log(auth.toString());
});
