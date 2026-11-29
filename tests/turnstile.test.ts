import test, { beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { GET, POST } from "../app/api/verification/route";
import { POST as chat } from "../app/api/chat/route";
import { POST as access } from "../app/api/access/route";
import { GET as status } from "../app/api/status/route";
import { issueVisitorCookie, requireVisitor, turnstileSettings, validateVisitorToken, visitorSession, VISITOR_SESSION_SECONDS } from "../lib/turnstile";

const base = "https://ccis-ai-mentor.vercel.app";
const originalFetch = global.fetch;
const envNames = ["TURNSTILE_SITE_KEY", "TURNSTILE_SECRET_KEY", "TURNSTILE_SESSION_SECRET", "VERCEL_ENV", "NODE_ENV"] as const;
let saved: Record<string, string | undefined>;
const request = (path = "/api/verification", body?: unknown, headers: Record<string, string> = {}) => new Request(base + path, {
  ...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }),
  headers: { origin: base, "Content-Type": "application/json", "x-forwarded-for": Math.random().toString(), ...headers },
});
const validResult = { success: true, hostname: "ccis-ai-mentor.vercel.app", action: "visitor-entry" };
beforeEach(() => {
  saved = Object.fromEntries(envNames.map(name => [name, process.env[name]]));
  Object.assign(process.env, { TURNSTILE_SITE_KEY: "0x-public-site-key", TURNSTILE_SECRET_KEY: "private-cloudflare-secret", TURNSTILE_SESSION_SECRET: "random-cookie-secret-".repeat(3), NODE_ENV: "test", VERCEL_ENV: "preview" });
});
afterEach(() => {
  for (const name of envNames) { if (saved[name] === undefined) delete process.env[name]; else Reflect.set(process.env, name, saved[name]); }
  global.fetch = originalFetch;
});

test("unverified callers cannot reach chat, status, or demo access", async () => {
  global.fetch = (async () => { throw new Error("Must not contact inference or Cloudflare."); }) as typeof fetch;
  for (const [handler, req] of [[chat, request("/api/chat", { messages: [{ role: "user", content: "Hello" }] })],
    [status, request("/api/status")], [access, request("/api/access", {})]] as const) {
    const response = await handler(req);
    assert.equal(response.status, 403);
    assert.equal((await response.json()).code, "verification_required");
  }
});
test("partial configuration and placeholders fail closed", async () => {
  for (const value of ["", "REPLACE_WITH_TURNSTILE_SECRET_KEY"]) {
    process.env.TURNSTILE_SECRET_KEY = value;
    assert.equal((await GET(request())).status, 503);
    assert.equal(requireVisitor(request())?.status, 503);
  }
  process.env.TURNSTILE_SECRET_KEY = "private-cloudflare-secret";
  process.env.TURNSTILE_SESSION_SECRET = "short";
  assert.equal(turnstileSettings().available, false);
});
test("production cannot use Cloudflare always-pass test credentials", () => {
  Object.assign(process.env, { NODE_ENV: "production" });
  process.env.TURNSTILE_SITE_KEY = "1x00000000000000000000AA";
  assert.equal(turnstileSettings().available, false);
});
test("production cannot disable the gate by dropping widget keys", () => {
  process.env.VERCEL_ENV = "production";
  delete process.env.TURNSTILE_SITE_KEY;
  delete process.env.TURNSTILE_SECRET_KEY;
  assert.equal(turnstileSettings().enabled, true);
  assert.equal(requireVisitor(request())?.status, 503);
});
test("the public challenge config never returns secrets", async () => {
  const response = await GET(request());
  const raw = await response.text();
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.match(raw, /0x-public-site-key/);
  assert.doesNotMatch(raw, /private-cloudflare-secret|random-cookie-secret/);
});
test("only successful Siteverify with this hostname and action can issue a cookie", async () => {
  const calls: { url: string; body: Record<string, string> }[] = [];
  global.fetch = (async (url, init) => { calls.push({ url: String(url), body: JSON.parse(String(init?.body)) }); return Response.json(validResult); }) as typeof fetch;
  const response = await POST(request("/api/verification", { token: "cloudflare-token" }));
  assert.equal(response.status, 200);
  assert.equal(calls[0].url, "https://challenges.cloudflare.com/turnstile/v0/siteverify");
  assert.deepEqual(calls[0].body, { secret: "private-cloudflare-secret", response: "cloudflare-token" });
  const cookie = response.headers.get("set-cookie")!;
  assert.match(cookie, /^__Host-ccis-visitor=/);
  for (const flag of ["HttpOnly", "Secure", "SameSite=Strict", "Path=/", "Max-Age=28800"]) assert.ok(cookie.includes(flag));
  assert.doesNotMatch(cookie, /Domain=|private-cloudflare-secret|cloudflare-token/);
  const followup = request("/api/verification", undefined, { cookie: cookie.split(";")[0] });
  assert.equal((await (await GET(followup)).json()).state, "verified");
  assert.equal(requireVisitor(followup), null);
});
test("forged, replayed, wrong-host and wrong-action tokens are rejected", async () => {
  for (const result of [{ success: false, "error-codes": ["timeout-or-duplicate"] }, { ...validResult, success: "true" },
    { ...validResult, hostname: "attacker.example" }, { ...validResult, action: "other-form" }, { success: true }]) {
    global.fetch = (async () => Response.json(result)) as typeof fetch;
    const response = await POST(request("/api/verification", { token: "forged-token" }));
    assert.equal(response.status, 400); assert.equal(response.headers.get("set-cookie"), null);
  }
});
test("network failures reject verification without leaking details", async () => {
  global.fetch = (async () => { throw new Error("private-cloudflare-secret upstream detail"); }) as typeof fetch;
  const response = await POST(request("/api/verification", { token: "token" }));
  assert.equal(response.status, 503);
  assert.doesNotMatch(await response.text(), /private-cloudflare-secret/);
  assert.equal(response.headers.get("set-cookie"), null);
});
test("invalid Cloudflare secret configuration cannot issue a visitor cookie", async () => {
  global.fetch = (async () => Response.json({ success: false, "error-codes": ["invalid-input-secret"] })) as typeof fetch;
  const response = await POST(request("/api/verification", { token: "token" }));
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("set-cookie"), null);
});
test("missing or oversized tokens and cross-origin requests never call Siteverify", async () => {
  global.fetch = (async () => { throw new Error("Must not call Siteverify."); }) as typeof fetch;
  for (const token of ["", null, "a".repeat(2049)]) assert.equal((await POST(request("/api/verification", { token }))).status, 400);
  assert.equal((await POST(request("/api/verification", { token: "token" }, { origin: "https://other.example" }))).status, 403);
  assert.equal(await validateVisitorToken("a".repeat(2049), request()), false);
});
test("visitor cookies reject tampering, expiry, other hostnames and rotated signing keys", () => {
  const now = Date.now();
  const cookie = issueVisitorCookie(request(), now).split(";")[0];
  const req = request("/api/verification", undefined, { cookie });
  assert.equal(visitorSession(req, now).verified, true);
  assert.equal(visitorSession(req, now + VISITOR_SESSION_SECONDS * 1000 + 1).verified, false);
  assert.equal(visitorSession(request("/api/verification", undefined, { cookie: cookie + "x" }), now).verified, false);
  assert.equal(visitorSession(new Request("https://other.example/api/verification", { headers: { cookie } }), now).verified, false);
  process.env.TURNSTILE_SESSION_SECRET = "a-different-signing-key-".repeat(3);
  assert.equal(visitorSession(req, now).verified, false);
});
