import { z } from "zod";
import { workspaceFileSchema } from "./chat";
export type WorkspaceFile = z.infer<typeof workspaceFileSchema>;
export const workspaceSchema = z.array(workspaceFileSchema).max(4).refine(files => new Set(files.map(file => file.path)).size === files.length);

// Migrate the exact, unedited pair that older builds saved on first visit.
const legacyStarter: WorkspaceFile[] = [
  { path: "index.html", content: "<!doctype html>\n<html lang=\"en\">\n<head><meta charset=\"utf-8\"><title>My workspace</title></head>\n<body>\n  <h1>Hello, CodeHub.</h1>\n  <p>Edit this HTML or ask the coding agent for a small change.</p>\n</body>\n</html>" },
  { path: "main.js", content: "// Run JavaScript to see real console output.\nconsole.log('Hello from the browser workspace!');" },
];

export function restoreFiles(value: string | null): WorkspaceFile[] {
  const parsed = workspaceSchema.safeParse(JSON.parse(value || "[]"));
  if (!parsed.success) return [];
  const files = parsed.data;
  if (files.length === legacyStarter.length && files.every((file, i) =>
    file.path === legacyStarter[i].path && file.content === legacyStarter[i].content)) return [];
  return files;
}

export function previewDocument(files: WorkspaceFile[], selected = "") {
  const html = files.filter(file => file.path.endsWith(".html"));
  const source = (html.find(file => file.path === selected) || html[0])?.content;
  if (!source?.trim()) return "";
  const doc = new DOMParser().parseFromString(source, "text/html");
  doc.querySelectorAll("script,iframe,object,embed,form,base,meta,link").forEach(node => node.remove());
  doc.querySelectorAll("*").forEach(node => {
    for (const attribute of [...node.attributes]) {
      if (/^on/i.test(attribute.name) || ["href", "srcdoc", "action", "formaction", "target"].includes(attribute.name)) node.removeAttribute(attribute.name);
    }
  });
  const csp = doc.createElement("meta"); csp.httpEquiv = "Content-Security-Policy";
  csp.content = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src 'none'; base-uri 'none'; form-action 'none'";
  doc.head.prepend(csp);
  const style = doc.createElement("style"); style.textContent = files.filter(file => file.path.endsWith(".css")).map(file => file.content).join("\n"); doc.head.append(style);
  return "<!doctype html>" + doc.documentElement.outerHTML;
}

// JavaScript executes only after the user clicks Run, inside a worker in an
// opaque-origin sandboxed iframe. No model-generated code runs in the app realm.
export function runJavaScript(code: string, report: (line: string, error: boolean, done: boolean) => void): () => void {
  const frame = document.createElement("iframe"); frame.hidden = true; frame.sandbox.add("allow-scripts");
  const token = crypto.randomUUID(); let ended = false;
  const workerSource = `const print=(...args)=>postMessage({text:args.map(x=>{try{return typeof x==='string'?x:JSON.stringify(x)}catch{return String(x)}}).join(' ').slice(0,4000)});console.log=console.info=console.warn=print;console.error=(...args)=>postMessage({text:args.map(String).join(' ').slice(0,4000),error:true});\ntry {\n${code}\n;postMessage({done:true});\n} catch(error) {postMessage({text:String(error),error:true});postMessage({done:true,failed:true})}`;
  const encoded = JSON.stringify(workerSource).replace(/</g, "\\u003c");
  frame.srcdoc = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; worker-src blob:; connect-src 'none'; base-uri 'none'; form-action 'none'"><script>const w=new Worker(URL.createObjectURL(new Blob([${encoded}],{type:'text/javascript'})));let lines=0;w.onmessage=e=>{if(lines++<100||e.data.done)parent.postMessage({token:${JSON.stringify(token)},...e.data},'*');if(e.data.done)w.terminate()};w.onerror=e=>{parent.postMessage({token:${JSON.stringify(token)},text:e.message,error:true,done:true,failed:true},'*');w.terminate()};</script>`;
  const cleanup = () => { if (ended) return; ended = true; clearTimeout(timer); window.removeEventListener("message", receive); frame.remove(); };
  const receive = (event: MessageEvent) => {
    if (event.source !== frame.contentWindow || event.data?.token !== token) return;
    if (event.data.text) report(String(event.data.text).slice(0, 4000), !!event.data.error, false);
    if (event.data.done) { report(event.data.failed ? "Run failed." : "Run finished.", !!event.data.failed, true); cleanup(); }
  };
  const timer = window.setTimeout(() => { report("Stopped after 2 seconds (browser execution limit).", true, true); cleanup(); }, 2000);
  window.addEventListener("message", receive); document.body.append(frame);
  return cleanup;
}

export function mergeFiles(files: WorkspaceFile[], incoming: WorkspaceFile[]) {
  const replacements = new Map(incoming.map(file => [file.path, file]));
  return [...files.map(file => replacements.get(file.path) ?? file),
    ...incoming.filter(file => !files.some(old => old.path === file.path))];
}

export async function importFiles(files: WorkspaceFile[], picked: File[]) {
  const backup = picked.length === 1 && /^ccis-workspace(?: \(\d+\))?\.json$/i.test(picked[0].name);
  if (!picked.length || picked.length > 4 || picked.some(file => file.size > (backup ? 320000 : 48000))) throw new Error("Invalid size");
  if (backup) return workspaceSchema.parse(JSON.parse(await picked[0].text()));
  const incoming = await Promise.all(picked.map(async file => ({ path: file.name, content: await file.text() })));
  return workspaceSchema.parse(mergeFiles(files, workspaceSchema.parse(incoming)));
}
