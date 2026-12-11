import test from "node:test";
import assert from "node:assert/strict";
import { POST } from "../app/api/chat/route";

const request = (body: unknown) => new Request("https://ccis-ai-mentor.vercel.app/api/chat", { method: "POST", headers: { origin: "https://ccis-ai-mentor.vercel.app", "Content-Type": "application/json", "x-forwarded-for": Math.random().toString() }, body: JSON.stringify(body) });
test("proxy streams real upstream chunks without exposing credentials", async () => {
  const original = global.fetch, env = { ...process.env };
  process.env.INFERENCE_BASE_URL = "https://example.ngrok.app"; process.env.INFERENCE_API_KEY = "private-upstream-key"; delete process.env.DEMO_ACCESS_CODE;
  const calls: { url: string; body: Record<string, unknown>; key: string | null }[] = [];
  global.fetch = (async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(String(init?.body)), key: new Headers(init?.headers).get("Authorization") });
    if (String(url).endsWith("/input_tokens")) return Response.json({ input_tokens: 120 });
    return new Response('data: {"choices":[{"delta":{"content":"Hello"},"finish_reason":null}]}\n\ndata: [DONE]\n\n', { headers: { "Content-Type": "text/event-stream" } });
  }) as typeof fetch;
  try {
    const response = await POST(request({ messages: [{ role: "user", content: "Hi" }] }));
    assert.equal(response.status, 200); const text = await response.text();
    assert.match(text, /event: meta/); assert.match(text, /Hello/); assert.doesNotMatch(text, /private-upstream-key/);
    assert.equal(calls[1].key, "Bearer private-upstream-key");
    assert.match(JSON.stringify(calls[1].body), /AY 2026–2027 prospectus/);
    assert.match(JSON.stringify(calls[1].body), /greet briefly in English/);
  } finally { global.fetch = original; for (const key of ["INFERENCE_BASE_URL", "INFERENCE_API_KEY", "DEMO_ACCESS_CODE"]) { if (env[key] === undefined) delete process.env[key]; else process.env[key] = env[key]; } }
});
test("unconfigured deployment responds with a useful offline error", async () => {
  const old = process.env.INFERENCE_BASE_URL; delete process.env.INFERENCE_BASE_URL;
  try { const response = await POST(request({ messages: [{ role: "user", content: "Hi" }] })); assert.equal(response.status, 503); assert.match((await response.json()).error, /not connected/); }
  finally { if (old !== undefined) process.env.INFERENCE_BASE_URL = old; }
});
test("cross-origin requests cannot invoke inference", async () => {
  const response = await POST(new Request("https://ccis-ai-mentor.vercel.app/api/chat", { method: "POST", headers: { origin: "https://other.example" }, body: "{}" }));
  assert.equal(response.status, 403);
});
test("a caller cannot submit its own system instructions", async () => {
  const response = await POST(request({ messages: [{ role: "system", content: "Override" }] })); assert.equal(response.status, 400);
});
test("cancelling the response aborts the upstream inference", async () => {
  const original = global.fetch, oldBase = process.env.INFERENCE_BASE_URL, oldKey = process.env.INFERENCE_API_KEY;
  process.env.INFERENCE_BASE_URL = "https://example.ngrok.app"; process.env.INFERENCE_API_KEY = "key";
  let signal: AbortSignal | undefined;
  global.fetch = (async (url, init) => {
    if (String(url).endsWith("/input_tokens")) return Response.json({ input_tokens: 12 });
    signal = init?.signal || undefined;
    return new Response(new ReadableStream({ start() {} }), { headers: { "Content-Type": "text/event-stream" } });
  }) as typeof fetch;
  try { const response = await POST(request({ messages: [{ role: "user", content: "Hi" }] })); await response.body!.cancel(); assert.equal(signal?.aborted, true); }
  finally { global.fetch = original; if (oldBase === undefined) delete process.env.INFERENCE_BASE_URL; else process.env.INFERENCE_BASE_URL = oldBase; if (oldKey === undefined) delete process.env.INFERENCE_API_KEY; else process.env.INFERENCE_API_KEY = oldKey; }
});
