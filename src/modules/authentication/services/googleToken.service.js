import { createPublicKey } from "node:crypto";
import jwt from "jsonwebtoken";
import { authConfig } from "../config/auth.config.js";
import AppError from "../../../core/AppError.js";

// Google ka ID token (login button se) jaanchna: signature Google ki public key se, phir aud / iss / exp.
// Browser ki kisi baat par bharosa nahi - email sirf is token se liya jaata hai.

const ISSUERS = ["https://accounts.google.com", "accounts.google.com"];
const MIN_REFETCH_MS = 60 * 1000; // anjaan "kid" bhejkar koi hamse baar-baar Google ko call na karwaye

let cache = { keys: new Map(), expiresAt: 0, fetchedAt: 0 };

const invalid = () => new AppError("Google sign-in could not be verified", 401, { code: "GOOGLE_TOKEN_INVALID" });
const unavailable = () => new AppError("Google sign-in is not available right now", 503, { code: "GOOGLE_UNAVAILABLE" });

const fetchKeys = async () => {
  try {
    const res = await fetch(authConfig.google.jwksUrl, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { keys } = await res.json();
    const maxAge = Number(/max-age=(\d+)/.exec(res.headers.get("cache-control") || "")?.[1]) || 3600;
    const now = Date.now();
    cache = {
      keys: new Map(keys.map((k) => [k.kid, createPublicKey({ key: k, format: "jwk" })])),
      expiresAt: now + maxAge * 1000,
      fetchedAt: now,
    };
  } catch (error) {
    console.error("[auth] Google keys nahi mili:", error.message);
    throw unavailable();
  }
};

const keyFor = async (kid) => {
  const now = Date.now();
  // Google keys badalta rehta hai: cache purana ho ya kid naya ho to dobara lao
  if (now >= cache.expiresAt || (!cache.keys.has(kid) && now - cache.fetchedAt > MIN_REFETCH_MS)) await fetchKeys();
  return cache.keys.get(kid);
};

/** ID token -> { email, name }. Galat / purana / kisi aur app ka token: GOOGLE_TOKEN_INVALID */
export const verifyGoogleToken = async (credential) => {
  const header = jwt.decode(credential, { complete: true })?.header;
  if (header?.alg !== "RS256" || !header.kid) throw invalid();
  const key = await keyFor(header.kid);
  if (!key) throw invalid();

  let claims;
  try {
    claims = jwt.verify(credential, key, {
      algorithms: ["RS256"],
      audience: authConfig.google.clientId,
      issuer: ISSUERS,
      clockTolerance: 30,
    });
  } catch {
    throw invalid();
  }

  const email = String(claims.email || "").trim().toLowerCase();
  if (!claims.exp || !email || claims.email_verified !== true) throw invalid();

  // Google sirf @gmail.com aur Workspace (hd) email ka pakka maalik jaanta hai. Kisi aur email (jaise yahoo)
  // par bana Google account baad mein kisi aur ka ho sakta hai -> wahan OTP hi.
  if (!email.endsWith("@gmail.com") && !claims.hd) {
    throw new AppError("Please sign in with OTP for this email", 403, { code: "GOOGLE_USE_OTP" });
  }
  return { email, name: String(claims.name || "").trim().slice(0, 150) || null };
};
