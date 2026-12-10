import jwt from "jsonwebtoken";
import { authConfig } from "../config/auth.config.js";

// Token mein sirf user id aur tokenVersion. Role/permissions har request par
// DB se aate hain, taaki permission badalte hi turant laagu ho (purana token
// purani permissions na chalaye).

export const signAccessToken = (user) =>
  jwt.sign({ sub: String(user.id), ver: user.tokenVersion }, authConfig.jwt.secret, {
    expiresIn: authConfig.jwt.expiresIn,
    algorithm: "HS256",
  });

export const verifyAccessToken = (token) =>
  jwt.verify(token, authConfig.jwt.secret, { algorithms: ["HS256"] });

export const cookieOptions = () => ({
  httpOnly: true, // JavaScript token nahi padh sakti (XSS se bachav)
  secure: authConfig.cookie.secure,
  sameSite: "lax",
  path: "/",
  domain: authConfig.cookie.domain,
  maxAge: authConfig.cookie.maxAgeMs,
});
