import test from "node:test";
import assert from "node:assert/strict";
import { conversation, requestReply } from "../lib/inference-client";
import { prepareMessages } from "../lib/server";
import { importFiles, restoreFiles } from "../lib/workspace";
import { replaysFromAnswer } from "../lib/algorithm-trace";

test("only finished turns reach the next prompt and the newest question stays intact", () => {
  const pair = (raw: string, state = "complete") => [{ role: "user", raw }, { role: "assistant", raw: "<think>plan</think>Answer", state }];
  const output = conversation([...pair("old"), ...pair("failed", "error"), ...pair("half", "stopped")], "fresh");
  assert.deepEqual(output.messages.map(item => item.content), ["old", "Answer", "fresh"]);
  const huge = conversation(Array.from({length: 20}, () => pair("a".repeat(12000))).flat(), "b".repeat(12000));
  assert.equal(huge.trimmed, true);
  assert.equal(huge.messages.length, 5);
  assert.equal(huge.messages.at(-1)?.content.length, 12000);
});

test("long chats retain the maximum fitting number of turns with bounded round trips", async () => {
  const messages = Array.from({length:31}, (_,i) => ({role:i%2 ? "assistant" as const : "user" as const, content:String(i)}));
  let requests = 0;
  const output = await prepareMessages({messages, workspace:[], mode:"chat", approach:false}, new AbortController().signal, {base:"https://test.example",key:"local"}, async (_,options) => {
    requests++;
    return Response.json({input_tokens: JSON.parse(String(options?.body)).messages.length * 200});
  });
  assert.ok(requests <= 5);
  assert.equal(output.trimmed, 13);
  assert.equal(output.messages[1].content, "26");
  assert.equal(output.messages.at(-1)?.content, "30");
});

test("reasoning alone, broken streams and explicit server errors allow retry", async t => {
  let body = "";
  t.mock.method(globalThis, "fetch", async () => new Response(body, {headers:{"content-type":"text/event-stream"}}));
  const read = () => requestReply({messages:[{role:"user",content:"hello"}], workspace:[], mode:"chat", approach:true}, new AbortController().signal, () => {});
  body = 'data: {"choices":[{"delta":{"reasoning_content":"approach"}}]}\n\ndata: [DONE]\n\n';
  await assert.rejects(read, /No answer/);
  body = 'data: {"choices":[{"delta":{"content":"hello"}}]}\n\n';
  await assert.rejects(read, /interrupted/);
  body += 'event: error\ndata: {"error":"lost connection"}\n\n';
  await assert.rejects(read, /lost connection/);
  body = 'event: meta\ndata: {"inputTokens":300,"trimmed":1}\n\ndata: {"choices":[{"delta":{"content":"hi"},"finish_reason":"stop"}],"usage":{"completion_tokens":2}}\n\ndata: [DONE]';
  assert.deepEqual(await read(), {raw:"hi",tokens:302,trimmed:true,limited:false});
});

test("restore a large numbered workspace backup and preserve JS file execution order", async () => {
  const files = ["one.js","two.js","three.js","four.js"].map(path => ({path,content:"a".repeat(12000)}));
  assert.deepEqual(await importFiles([], [new File([JSON.stringify(files)], "ccis-workspace (2).json")]), files);
  const updated = await importFiles(files,[new File(["updated"],"one.js")]);
  assert.equal(updated[0].content,"updated");
  await assert.rejects(importFiles(files,[new File(["extra"],"five.js")]));
});

test("Python 3 merge sort playback follows the actual comparisons and returned values", () => {
  const source = [
    "```Python3","def merge_sort(lst):","    if len(lst) <= 1:", "        return lst",
    "    mid = len(lst) // 2","    left = merge_sort(lst[:mid])","    right = merge_sort(lst[mid:])",
    "    return merge(left, right)","def merge(left, right):","    result = []",
    "    while left and right:", "        if left[0] < right[0]:","            result.append(left.pop(0))",
    "        else:", "            result.append(right.pop(0))","    result.extend(left)","    result.extend(right)","    return result","```"
  ].join("\n");
  const [trace] = replaysFromAnswer(source,"use [6,2,8,3]");
  assert.deepEqual(trace.frames.at(-1)?.values, ["2","3","6","8"]);
  assert.ok(trace.frames.some(frame => frame.detail?.includes("6 < 2 → False")));
  assert.match(trace.frames.at(-1)?.detail || "", /returned/);
});

test("only untouched built-in files are cleared on upgrade", () => {
  const starter = [
  { path: "index.html", content: "<!doctype html>\n<html lang=\"en\">\n<head><meta charset=\"utf-8\"><title>My workspace</title></head>\n<body>\n  <h1>Hello, CodeHub.</h1>\n  <p>Edit this HTML or ask the coding agent for a small change.</p>\n</body>\n</html>" },
  { path: "main.js", content: "// Run JavaScript to see real console output.\nconsole.log('Hello from the browser workspace!');" },
];

  assert.deepEqual(restoreFiles(null), []);
  assert.deepEqual(restoreFiles(JSON.stringify(starter)), []);
  starter[0].content += "My edits";
  assert.deepEqual(restoreFiles(JSON.stringify(starter)), starter);
  assert.deepEqual(restoreFiles(JSON.stringify(starter.slice(1))), starter.slice(1));
});
