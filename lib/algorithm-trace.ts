import { parser } from "@lezer/python";
import type { SyntaxNode } from "@lezer/common";

export type Frame = { caption: string; values: string[]; active: number[]; detail?: string };
export type Trace = { title: string; tree?: boolean; frames: Frame[] };
type Value = number | number[] | undefined;
type Scope = Map<string, Value>;

function unsupported(): never { throw new Error("Outside replay subset"); }
function integer(v: Value): number {
  if (typeof v !== "number" || !Number.isSafeInteger(v)) unsupported();
  return v;
}
function truth(v: Value) { return Array.isArray(v) ? v.length > 0 : Boolean(v); }
function children(n: SyntaxNode) {
  const result: SyntaxNode[] = [];
  for (let c = n.firstChild; c; c = c.nextSibling) if (c.name !== "Comment") result.push(c);
  return result;
}

// Interpret a bounded Python subset. No host APIs, imports, eval, or arbitrary calls.
function simulate(source: string, example?: number[], target?: number): Trace | null {
  const root = parser.parse(source);
  root.iterate({ enter(node) { if (node.type.isError) unsupported(); } });
  const frames: Frame[] = [];
  const functions = new Map<string, SyntaxNode>();
  let fuel = 2500, depth = 0;
  const tick = () => { if (--fuel < 0) unsupported(); };
  const text = (n: SyntaxNode) => source.slice(n.from, n.to);
  const snap = (n: SyntaxNode, arr: number[], indices: number[]) => {
    if (frames.length >= 180 || arr.length > 16) unsupported();
    if (!arr.length) return;
    const line = source.slice(0, n.from).split("\n").length;
    frames.push({ caption: "Line " + line + " · " + text(n).trim(), values: arr.map(String), active: [...new Set(indices)] });
  };
  function slot(n: SyntaxNode, env: Scope): [number[], number] {
    const [base, sub] = children(n);
    if (sub?.name !== "Subscript") unsupported();
    const arr = expr(base, env);
    const parts = children(sub);
    if (!Array.isArray(arr) || parts.length !== 3) unsupported();
    const raw = integer(expr(parts[1], env));
    const i = raw < 0 ? raw + arr.length : raw;
    if (i < 0 || i >= arr.length) unsupported();
    return [arr, i];
  }
  function expr(n: SyntaxNode, env: Scope): Value {
    tick();
    const c = children(n), name = text(n);
    switch (n.name) {
      case "Number": return /^\d+$/.test(name) ? integer(Number(name)) : unsupported();
      case "VariableName": return env.has(name) ? env.get(name) : unsupported();
      case "ParenthesizedExpression": return expr(c[1], env);
      case "UnaryExpression": return text(c[0]) === "-" ? -integer(expr(c[1], env)) : unsupported();
      case "ArrayExpression": {
        const arr = c.slice(1,-1).filter(x => x.name !== ",").map(x => integer(expr(x, env)));
        snap(n, arr, []); return arr;
      }
      case "MemberExpression": {
        const slice = c[1]?.getChild("Slice");
        if (slice) {
          const arr = expr(c[0], env), parts = children(slice);
          const colon = parts.findIndex(part => part.name === ":");
          if (!Array.isArray(arr) || parts.filter(part => part.name === ":").length !== 1) unsupported();
          const result = arr.slice(colon ? integer(expr(parts[0],env)) : 0, parts[colon+1] ? integer(expr(parts[colon+1],env)) : undefined);
          snap(n,result,[]); return result;
        }
        const [a,i] = slot(n, env); snap(n,a,[i]); return a[i];
      }
      case "BinaryExpression": {
        const op = text(c[1]);
        if (op === "and" || op === "or") {
          const left = expr(c[0],env);
          return truth(left) === (op === "and") ? expr(c[2],env) : left;
        }
        if (op === "+") {
          const left = expr(c[0], env), right = expr(c[2], env);
          if (Array.isArray(left) && Array.isArray(right)) {
            const result = left.concat(right); snap(n,result,[]); return result;
          }
          return integer(integer(left) + integer(right));
        }
        const reads: [number[], number][] = [];
        const operand = (node: SyntaxNode) => {
          if (node.name !== "MemberExpression" || c[1].name !== "CompareOp") return integer(expr(node, env));
          const access = slot(node, env);
          reads.push(access);
          return access[0][access[1]];
        };
        const a = operand(c[0]), b = operand(c[2]);
        for (const arr of new Set(reads.map(([list]) => list))) {
          snap(n, arr, reads.filter(([list]) => list === arr).map(([, index]) => index));
          const comparison: Record<string, boolean> = {
            "<": a < b, ">": a > b, "==": a === b, "!=": a !== b, "<=": a <= b, ">=": a >= b,
          };
          if (op in comparison) frames[frames.length - 1].detail = a + " " + op + " " + b + " → " + (comparison[op] ? "True" : "False");
        }
        switch (text(c[1])) {
          case "+": return integer(a+b); case "-": return integer(a-b);
          case "*": return integer(a*b); case "//": return integer(Math.floor(a/b));
          case ">": return +(a>b); case "<": return +(a<b); case "==": return +(a===b);
          case ">=": return +(a>=b); case "<=": return +(a<=b); case "!=": return +(a!==b);
          default: return unsupported();
        }
      }
      case "CallExpression": {
        if (c[0].name === "MemberExpression") {
          const [base, dot, property] = children(c[0]);
          if (dot?.name !== "." || !property) unsupported();
          const list = expr(base,env), args = children(c[1]).slice(1,-1);
          if (!Array.isArray(list) || args.length > 1) unsupported();
          const arg = args.length ? expr(args[0],env) : undefined;
          if (text(property) === "pop") {
            let i = arg === undefined ? -1 : integer(arg);
            if (i < 0) i += list.length;
            if (i < 0 || i >= list.length) unsupported();
            snap(n,list,[i]); return list.splice(i,1)[0];
          }
          if (text(property) === "append") list.push(integer(arg));
          else if (text(property) === "extend" && Array.isArray(arg)) list.push(...arg);
          else unsupported();
          snap(n,list,[]); return undefined;
        }
        if (c[0].name !== "VariableName") unsupported();
        const fn = text(c[0]);
        if (fn === "print") {
          for (const arg of children(c[1]).slice(1,-1)) {
            if (arg.name === "," || arg.name === "String") continue;
            if (arg.name === "FormatString") {
              for (const replacement of children(arg)) {
                const parts = children(replacement);
                if (replacement.name !== "FormatReplacement" || parts.length !== 3) unsupported();
                expr(parts[1],env);
              }
            } else expr(arg,env);
          }
          return undefined;
        }
        const args = children(c[1]).slice(1,-1).filter(x => x.name !== ",").map(x => expr(x,env));
        if (fn === "len" && args.length === 1 && Array.isArray(args[0])) return args[0].length;
        if (fn === "range" && args.length >= 1 && args.length <= 3) {
          const nums = args.map(integer), start = nums.length === 1 ? 0 : nums[0], end = nums.length === 1 ? nums[0] : nums[1], step = nums[2] ?? 1;
          if (!step) unsupported();
          const length = Math.max(0,Math.ceil((end-start)/step));
          if (length > 128) unsupported();
          return Array.from({length}, (_,i) => start+i*step);
        }
        const def = functions.get(fn);
        if (!def || ++depth > 6) unsupported();
        const [, ,params, body] = children(def);
        const names = children(params).slice(1,-1).filter(x=>x.name !== ",");
        if (names.length !== args.length || names.some(x=>x.name !== "VariableName")) unsupported();
        const local = new Map(names.map((x,i)=>[text(x),args[i]]));
        const result = block(body, local);
        depth--;
        if (depth === 0 && result?.value !== undefined && frames.length) {
          const last = frames[frames.length - 1];
          const value = Array.isArray(result.value) ? "[" + result.value.join(", ") + "]" : result.value;
          last.detail = (last.detail ? last.detail + "  ·  " : "") + fn + " returned " + value;
        }
        return result?.value;
      }
      default: return unsupported();
    }
  }
  function block(body: SyntaxNode, env: Scope): {value: Value} | undefined {
    for (const n of children(body)) {
      tick(); const c = children(n);
      switch(n.name) {
        case ":": break;
        case "FunctionDefinition":
          if (depth || c.length !== 4 || ["len","range","print"].includes(text(c[1]))) unsupported();
          functions.set(text(c[1]),n); break;
        case "ExpressionStatement": expr(c[0],env); break;
        case "ReturnStatement": return {value:c[1] ? expr(c[1],env) : undefined};
        case "AssignStatement": {
          const k = c.findIndex(x=>x.name==="AssignOp" && text(x)==="=");
          if (k<1) unsupported();
          const rhs=c.slice(k+1).filter(x=>x.name!==",").map(x=>expr(x,env));
          const lhs=c.slice(0,k).filter(x=>x.name!==",");
          if (lhs.length!==rhs.length) unsupported();
          const writes = new Map<number[],number[]>();
          lhs.forEach((x,i)=>{
            if(x.name==="VariableName") env.set(text(x),rhs[i]);
            else if(x.name==="MemberExpression") {
              const [a,j]=slot(x,env); a[j]=integer(rhs[i]); writes.set(a,[...(writes.get(a)??[]),j]);
            } else unsupported();
          });
          for(const [a,indices] of writes) snap(n,a,indices);
          break;
        }
        case "UpdateStatement": {
          if (c[0].name !== "VariableName") unsupported();
          const key = text(c[0]), old = integer(env.get(key)), delta = integer(expr(c[2],env));
          if (!["+=", "-="].includes(text(c[1]))) unsupported();
          env.set(key, integer(text(c[1]) === "+=" ? old + delta : old - delta)); break;
        }
        case "ForStatement": {
          if(c.length!==5 || c[1].name!=="VariableName") unsupported();
          const seq=expr(c[3],env); if(!Array.isArray(seq)) unsupported();
          for(const v of seq) { tick(); env.set(text(c[1]),v); const r=block(c[4],env); if(r)return r; }
          break;
        }
        case "WhileStatement":
          if(c.length!==3) unsupported();
          while(truth(expr(c[1],env))) { tick(); const r=block(c[2],env); if(r)return r; } break;
        case "IfStatement":
          for(let i=0;i<c.length;) {
            const otherwise=c[i].name==="else";
            if(otherwise || truth(expr(c[i+1],env))) {
              const r=block(c[i+(otherwise?1:2)],env); if(r)return r; break;
            }
            i+=3;
          } break;
        default: unsupported();
      }
    }
  }
  block(root.topNode,new Map());
  if (example && functions.size > 0 && children(root.topNode).every(node => node.name === "FunctionDefinition")) {
    const [name, definition] = [...functions].find(([name]) => /^merge_?sort$/i.test(name)) ?? [...functions][0];
    const params = children(children(definition)[2]);
    const names = params.slice(1, -1).filter(node => node.name !== ",");
    if (names.every(node => node.name === "VariableName") && (names.length === 1 || names.length === 2)) {
      const search = names.length === 2 && /^(target|key|needle|x|value)$/.test(text(names[1]));
      const tree = names.length === 2 && /^(i|idx|index|root)$/.test(text(names[1]));
      if (names.length === 2 && !search && !tree) return null;
      const values = example;
      const extra = search ? ", " + (target ?? values.at(-1)) : tree ? ", 0" : "";
      const call = name + "([" + values.join(", ") + "]" + extra + ")";
      const trace = simulate(source + "\n" + call);
      if (trace) return { ...trace, title: "Example call: " + call };
    }
  }
  return frames.length>=2 ? {title:"Python execution trace",frames} : null;
}

export function pythonExamples(answer: string) {
  const blocks = answer.matchAll(/^ {0,3}`{3}([^\n`]*?)\r?\n([\s\S]*?)^ {0,3}`{3}[ \t]*\r?$/gm);
  const results: string[] = [];
  for (const [, label, code] of blocks) {
    if (!/^(?:py|python3?)?$/i.test(label.trim()) || code.length > 8000) continue;
    results.push(code);
    if (results.length === 4) break;
  }
  return results;
}

export function replayFromAnswer(answer: string, prompt = ""): Trace | null {
  return traceExample(pythonExamples(answer)[0], prompt);
}

function traceExample(code: string | undefined, prompt: string): Trace | null {
  if (!code || code.length>8000) return null;
  try {
    const literal = prompt.match(/\[[^\[\]]*\]/)?.[0];
    let example: unknown = /def\s+binary_?search\b/i.test(code) ? [1, 3, 5, 8, 12] : [4, 2, 3];
    if (literal) { try { example = JSON.parse(literal); } catch { example = undefined; } }
    const valid = Array.isArray(example) && example.length <= 16 && example.every(Number.isSafeInteger);
    const target = prompt.match(/(?:target|finds?|search for)\s*(?:is|=|:)?\s*(-?\d+)/i);
    const values = valid && Array.isArray(example) ? example : undefined;
    const needle = target ? Number(target[1]) : undefined;
    try {
      const trace = simulate(code, values, needle);
      if (trace) return trace;
    } catch { /* The example driver may fail even when the function is traceable. */ }
    const statements = children(parser.parse(code).topNode);
    const defs = statements.filter(node => node.name === "FunctionDefinition");
    if (!defs.length || defs.length === statements.length || !values) return null;
    const functionsOnly = defs.map(node => code.slice(node.from,node.to)).join("\n");
    const isolated = simulate(functionsOnly, values, needle);
    return isolated ? { ...isolated, title: "Function only (" + isolated.title + "). Full example could not be replayed." } : null;
  } catch { return null; }
}

export function replaysFromAnswer(answer: string, prompt = ""): Trace[] {
  const blocks = pythonExamples(answer);
  return blocks.flatMap((block, index) => {
    const trace = traceExample(block, prompt);
    if (!trace) return [];
    const tree = /(?:tree|traversal|preorder|inorder|postorder|heap)/i.test(block) &&
      /2\s*\*\s*\w+\s*\+\s*1|\w+\s*\*\s*2\s*\+\s*1/.test(block);
    return [{ ...trace, tree, title: blocks.length > 1 ? "Code " + (index + 1) + " · " + trace.title : trace.title }];
  });
}
