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
