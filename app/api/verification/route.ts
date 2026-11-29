import { allowRequest, sameOrigin } from "@/lib/server";
import { issueVisitorCookie, turnstileSettings, validateVisitorToken, visitorSession } from "@/lib/turnstile";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  const config = turnstileSettings();
  if (!config.available) return Response.json({ state: "unavailable", error: "Visitor verification is being configured. Please try again shortly." }, { status: 503, headers });
  const session = visitorSession(request);
  return Response.json({ state: session.verified ? "verified" : "required", siteKey: config.enabled ? config.siteKey : null, expiresAt: session.expiresAt }, { headers });
}
export async function POST(request: Request) {
  if (!sameOrigin(request)) return Response.json({ error: "Invalid request origin." }, { status: 403, headers });
  const config = turnstileSettings();
  if (!config.enabled || !config.available) return Response.json({ error: "Visitor verification is not available yet." }, { status: 503, headers });
  if (!allowRequest(request, "verification", 10)) return Response.json({ error: "Too many verification attempts. Please wait a minute." }, { status: 429, headers: { ...headers, "Retry-After": "60" } });
  if (Number(request.headers.get("content-length")) > 4096) return Response.json({ error: "Invalid verification request." }, { status: 413, headers });
  const raw = await request.text();
  if (raw.length > 4096) return Response.json({ error: "Invalid verification request." }, { status: 413, headers });
  let token: unknown;
  try { token = JSON.parse(raw).token; } catch { /* Reject malformed JSON. */ }
  if (typeof token !== "string" || !token.trim() || token.length > 2048) return Response.json({ error: "Complete the visitor check, then try again." }, { status: 400, headers });
  try {
    if (!await validateVisitorToken(token, request)) return Response.json({ error: "The visitor check expired or could not be verified. Please try again." }, { status: 400, headers });
    return Response.json({ ok: true }, { headers: { ...headers, "Set-Cookie": issueVisitorCookie(request) } });
  } catch {
    return Response.json({ error: "Cloudflare verification is temporarily unavailable. Please try again." }, { status: 503, headers });
  }
}
