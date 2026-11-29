import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const VISITOR_SESSION_SECONDS = 8 * 60 * 60;
export const TURNSTILE_ACTION = "visitor-entry";
const siteverify = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
type Settings = { enabled: boolean; available: boolean; siteKey: string; secret: string; signingKey: string };

export function turnstileSettings(): Settings {
  const siteKey = process.env.TURNSTILE_SITE_KEY?.trim() || "";
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim() || "";
  const signingKey = process.env.TURNSTILE_SESSION_SECRET || "";
  const enabled = process.env.VERCEL_ENV === "production" || !!(siteKey || secret);
  // Never allow Cloudflare's always-pass development keys on Production.
  const dummy = /^[123]x0+/.test(siteKey) || /^[123]x0+/.test(secret);
  const production = process.env.VERCEL_ENV === "production" || process.env.NODE_ENV === "production";
  return { enabled, available: !enabled || !!(siteKey && secret && secret !== "REPLACE_WITH_TURNSTILE_SECRET_KEY" && signingKey.length >= 32 && !(production && dummy)), siteKey, secret, signingKey };
}

function cookieName(request: Request) {
  return new URL(request.url).protocol === "https:" ? "__Host-ccis-visitor" : "ccis-visitor";
}
function signature(request: Request, payload: string, key: string) {
  return createHmac("sha256", key).update(`ccis-visitor:${new URL(request.url).hostname}:${payload}`).digest("base64url");
}
export function visitorSession(request: Request, now = Date.now()) {
  const settings = turnstileSettings();
  if (!settings.enabled) return { verified: true, expiresAt: null };
  if (!settings.available) return { verified: false, expiresAt: null };
  const name = cookieName(request) + "=";
  const value = request.headers.get("cookie")?.split(";").map(part => part.trim()).find(part => part.startsWith(name))?.slice(name.length);
  const match = value?.match(/^(v1\.([0-9]{10})\.[a-f0-9]{32})\.([A-Za-z0-9_-]{43})$/);
  if (!match) return { verified: false, expiresAt: null };
  const expiry = Number(match[2]), seconds = Math.floor(now / 1000);
  if (expiry <= seconds || expiry > seconds + VISITOR_SESSION_SECONDS + 30) return { verified: false, expiresAt: null };
  const expected = Buffer.from(signature(request, match[1], settings.signingKey));
  const actual = Buffer.from(match[3]);
  const verified = actual.length === expected.length && timingSafeEqual(actual, expected);
  return { verified, expiresAt: verified ? expiry * 1000 : null };
}
export function issueVisitorCookie(request: Request, now = Date.now()) {
  const settings = turnstileSettings();
  if (!settings.enabled || !settings.available) throw new Error("Visitor verification is not configured.");
  const payload = `v1.${Math.floor(now / 1000) + VISITOR_SESSION_SECONDS}.${randomBytes(16).toString("hex")}`;
  const value = payload + "." + signature(request, payload, settings.signingKey);
  return `${cookieName(request)}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${VISITOR_SESSION_SECONDS}${new URL(request.url).protocol === "https:" ? "; Secure" : ""}`;
}
export function requireVisitor(request: Request): Response | null {
  const settings = turnstileSettings();
  if (!settings.enabled) return null;
  if (!settings.available) return Response.json({ code: "verification_unavailable", error: "Visitor verification is being configured. Please try again shortly." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  if (!visitorSession(request).verified) return Response.json({ code: "verification_required", error: "Complete the visitor check to continue." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  return null;
}
export async function validateVisitorToken(token: string, request: Request, fetcher: typeof fetch = fetch) {
  const settings = turnstileSettings();
  if (!settings.enabled || !settings.available || !token || token.length > 2048) return false;
  const response = await fetcher(siteverify, {
    method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store",
    signal: AbortSignal.timeout(8000), body: JSON.stringify({ secret: settings.secret, response: token }),
  });
  if (!response.ok) throw new Error("Verification service unavailable.");
  const result = await response.json();
  if (Array.isArray(result["error-codes"]) && result["error-codes"].some((code: string) => ["missing-input-secret", "invalid-input-secret", "internal-error"].includes(code))) {
    throw new Error("Verification service unavailable.");
  }
  return result.success === true && result.hostname === new URL(request.url).hostname && result.action === TURNSTILE_ACTION;
}
