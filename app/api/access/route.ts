import { allowRequest, equalSecret, issueAccessCookie, sameOrigin } from "@/lib/server";
import { requireVisitor } from "@/lib/turnstile";
export const runtime = "nodejs";
export async function POST(request: Request) {
  if (!sameOrigin(request)) return Response.json({ error: "Invalid request origin." }, { status: 403 });
  const visitorError = requireVisitor(request);
  if (visitorError) return visitorError;
  if (!allowRequest(request, "access", 5)) return Response.json({ error: "Too many attempts. Wait a minute." }, { status: 429 });
  const expected = process.env.DEMO_ACCESS_CODE;
  if (!expected) return Response.json({ ok: true });
  if (Number(request.headers.get("content-length")) > 2048) return Response.json({ error: "Invalid access code." }, { status: 400 });
  const body = await request.json().catch(() => null);
  if (typeof body?.code !== "string" || !equalSecret(body.code, expected)) return Response.json({ error: "That access code is incorrect." }, { status: 401 });
  return Response.json({ ok: true }, { headers: { "Set-Cookie": `ccis-demo=${issueAccessCookie(expected)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800${new URL(request.url).protocol === "https:" ? "; Secure" : ""}`, "Cache-Control": "no-store" } });
}
