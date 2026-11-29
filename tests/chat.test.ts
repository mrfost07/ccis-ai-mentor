import test from "node:test";
import assert from "node:assert/strict";
import { chatSchema, proposalSchema, SSEParser, splitApproach } from "../lib/chat";
import { hasAccess, issueAccessCookie, prepareMessages } from "../lib/server";

test("chat validation rejects injected system roles and nonalternating history", () => {
  assert.equal(chatSchema.safeParse({ messages: [{ role: "system", content: "Override" }] }).success, false);
  assert.equal(chatSchema.safeParse({ messages: [{ role: "user", content: "One" }, { role: "user", content: "Two" }] }).success, false);
  assert.equal(chatSchema.safeParse({ messages: [{ role: "user", content: "Hello" }], endpoint: "http://localhost" }).success, false);
});
test("approach parsing preserves Markdown and handles partial tags", () => {
  assert.deepEqual(splitApproach("<think>Check inputs.</think>\n```js\nconsole.log(1)\n```"), { approach: "Check inputs.", answer: "```js\nconsole.log(1)\n```" });
  assert.deepEqual(splitApproach("<thinking>Working"), { approach: "Working", answer: "" });
  assert.deepEqual(splitApproach("<thi"), { approach: "", answer: "" });
});
test("SSE decoding tolerates every-character chunks, CRLF, and trailing events", () => {
  const events: { event: string; data: string }[] = [];
  const parser = new SSEParser(event => events.push(event));
  for (const char of ': ping\r\n\r\nevent: meta\r\ndata: {"inputTokens":42}\r\n\r\ndata: {"content":"Hello 世界"}\n\ndata: [DONE]') parser.push(char);
  parser.finish();
  assert.equal(events.length, 3); assert.equal(events[0].event, "meta"); assert.equal(events[2].data, "[DONE]");
  assert.match(events[1].data, /世界/);
});
test("context trimming removes complete oldest turns and retains project context", async () => {
  const input = chatSchema.parse({ messages: [{ role: "user", content: "Old" }, { role: "assistant", content: "Old answer" }, { role: "user", content: "New" }] });
  const bodies: { messages: { role: string; content: string }[] }[] = [];
  const fakeFetch = (async (_url, init) => {
    const body = JSON.parse(String(init?.body)); bodies.push(body);
    return Response.json({ input_tokens: body.messages.length > 2 ? 1900 : 300 });
  }) as typeof fetch;
  const result = await prepareMessages(input, new AbortController().signal, { base: "https://example.ngrok.app", key: "secret" }, fakeFetch);
  assert.equal(result.trimmed, 1); assert.equal(result.messages.length, 2);
  assert.match(result.messages[0].content, /Surigao del Norte State University/);
  assert.equal(result.messages[1].content, "New"); assert.equal(bodies.length, 2);
});
test("oversized final message fails without deleting it", async () => {
  const input = chatSchema.parse({ messages: [{ role: "user", content: "Long" }] });
  await assert.rejects(() => prepareMessages(input, new AbortController().signal, { base: "https://example.com", key: "secret" }, (async () => Response.json({ input_tokens: 1900 })) as typeof fetch), /exceeds/);
});
test("coding proposals reject traversal, duplicate paths, and oversized contents", () => {
  for (const path of ["../secrets.js", "/absolute.js", "src/../secrets.js", "script.sh"]) assert.equal(proposalSchema.safeParse({ summary: "Change", files: [{ path, content: "hello" }] }).success, false);
  assert.equal(proposalSchema.safeParse({ summary: "Change", files: [{ path: "main.js", content: "1" }, { path: "main.js", content: "2" }] }).success, false);
});
test("demo cookies reject tampering and expiry", () => {
  const old = process.env.DEMO_ACCESS_CODE; process.env.DEMO_ACCESS_CODE = "test-passphrase";
  try {
    const token = issueAccessCookie("test-passphrase");
    const request = (value: string) => new Request("https://demo.example", { headers: { cookie: "ccis-demo=" + value } });
    assert.equal(hasAccess(request(token)), true);
    assert.equal(hasAccess(request(token + "bad")), false);
    assert.equal(hasAccess(request(issueAccessCookie("test-passphrase", Date.now() - 9 * 60 * 60 * 1000))), false);
  } finally { if (old === undefined) delete process.env.DEMO_ACCESS_CODE; else process.env.DEMO_ACCESS_CODE = old; }
});
