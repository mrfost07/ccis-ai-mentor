import assert from "node:assert/strict";
import test from "node:test";
import { replayFromAnswer } from "../lib/algorithm-trace";
const reply = (source: string) => ["```python",source,"```"].join("\n");

test("replay follows Python comparisons and swaps, including reversed comparisons", () => {
  const source = [
    "def sort(a):",
    "    for i in range(len(a)):",
    "        for j in range(len(a)-i-1):",
    "            if a[j] > a[j+1]:",
    "                a[j], a[j+1] = a[j+1], a[j]",
    "    return a",
    "print(sort([4,2,3]))"
  ].join("\n");
  for (const [code,expected] of [[source,["2","3","4"]],[source.replace(" > "," < "),["4","3","2"]]] as const) {
    const trace=replayFromAnswer(reply(code));
    assert.deepEqual(trace?.frames.at(-1)?.values,expected);
    assert.ok(trace?.frames.some(f=>f.caption.includes("Line 5") && f.active.length===2));
  }
});
test("unsupported, incomplete and over-budget code has no replay", () => {
  for(const sample of ["",reply("import os"),reply("a=[1,2]\nwhile 1:\n    a[0]=1"),"```python\na=[1,2]"]) assert.equal(replayFromAnswer(sample),null);
});
import {decodeProposal} from "../lib/chat";
test("function-only reply traces the supplied example", () => {
  const code = "def bubble_sort(lst):\n    n = len(lst)\n    for i in range(n-1):\n        for j in range(n-i-1):\n            if lst[j] > lst[j+1]:\n                lst[j], lst[j+1] = lst[j+1], lst[j]\n    return lst";
  const trace = replayFromAnswer(reply(code), "Try [8,1,3]");
  assert.deepEqual(trace?.frames.at(-1)?.values, ["1","3","8"]);
  assert.match(trace!.title, /8, 1, 3/);
  assert.deepEqual(replayFromAnswer(reply(code))?.frames.at(-1)?.values, ["2","3","4"]);
});
test("agent accepts an outer JSON fence and preserves file text", () => {
  const proposal = {summary:"Example",files:[{path:"demo.txt",content:"<think>literal</think>"}]};
  const wrapped = ["<think>summary</think>", "```json", JSON.stringify(proposal), "```"].join("\n");
  assert.deepEqual(decodeProposal(wrapped), proposal);
  assert.throws(() => decodeProposal(wrapped.slice(0,-2)));
});
