"use client";
import { requestVisitorCheck } from "@/lib/visitor-client";
import { DownloadSimple, FloppyDisk, Play, UploadSimple } from "@phosphor-icons/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { CodingAgent, type WorkTab } from "./ui/coding-agent";
import type { ComposerMessage } from "./ui/agent-composer";
import type { ThreadMessage } from "./ui/chat-thread";
import type { FileChange, HunkSelection } from "./ui/file-changes";
import type { TerminalRun } from "./ui/terminal-output";
import { Answer } from "./answer";
import { ScreenActions } from "./navigation";
import { decodeProposal, proposalSchema, SSEParser, workspaceFileSchema } from "@/lib/chat";
import { previewDocument, runJavaScript, workspaceSchema, type WorkspaceFile } from "@/lib/workspace";

type Turn = { id: string; role: "user" | "assistant"; raw: string; at: string; complete?: boolean; error?: string };
type Snapshot = { id: string; label: string; at: string; files: WorkspaceFile[]; changes: { path: string; additions: number; deletions: number }[] };
const initial: WorkspaceFile[] = [
  { path: "index.html", content: "<!doctype html>\n<html lang=\"en\">\n<head><meta charset=\"utf-8\"><title>My workspace</title></head>\n<body>\n  <h1>Hello, CodeHub.</h1>\n  <p>Edit this HTML or ask the coding agent for a small change.</p>\n</body>\n</html>" },
  { path: "main.js", content: "// Run JavaScript to see real console output.\nconsole.log('Hello from the browser workspace!');" },
];

export function MentorWorkspace() {
  const [files, setFiles] = useState<WorkspaceFile[]>(initial);
  const [selected, setSelected] = useState("index.html");
  const [draft, setDraft] = useState(initial[0].content);
  const [loaded, setLoaded] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [pending, setPending] = useState<WorkspaceFile[]>([]);
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<WorkTab>("changes");
  const [notice, setNotice] = useState("Ask explains, Plan outlines, and Act drafts changes for you to review.");
  const [online, setOnline] = useState(false);
  const [terminal, setTerminal] = useState<TerminalRun>({ command: "Browser JavaScript", cwd: "local workspace", lines: [{ text: "Click Run JavaScript to execute saved .js files. No shell, filesystem, or package installation is available.", stream: "info" }], status: "success" });
  const abort = useRef<AbortController | null>(null);
  const stopRun = useRef<(() => void) | null>(null);
  const upload = useRef<HTMLInputElement>(null);
  const started = useRef(0);
  const currentFile = files.find(file => file.path === selected);
  const preview = useMemo(() => loaded ? previewDocument(files) : "", [files, loaded]);

  useEffect(() => {
    let restored = initial;
    try { const parsed = workspaceSchema.safeParse(JSON.parse(localStorage.getItem("ccis-workspace-v1") || "null")); if (parsed.success && parsed.data.length) restored = parsed.data; } catch { /* Use the actual editable starter files. */ }
    setFiles(restored); setSelected(restored[0].path); setDraft(restored[0].content);
    setSnapshots([{ id: crypto.randomUUID(), label: "Workspace opened", at: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }), files: restored, changes: [] }]);
    setLoaded(true);
    fetch("/api/status", { signal: AbortSignal.timeout(8000) }).then(response => response.json()).then(data => {
      requestVisitorCheck(data);
      setOnline(data.state === "ready");
      if (data.state === "locked") setNotice("Open Chat and enter the demo access code, then return here.");
    }).catch(() => setOnline(false));
    return () => { abort.current?.abort(); stopRun.current?.(); };
  }, []);
  useEffect(() => {

    if (!loaded) return;
    try { localStorage.setItem("ccis-workspace-v1", JSON.stringify(files)); } catch { setNotice("Browser storage is unavailable. Download your workspace to keep it."); }
  }, [files, loaded]);

  function checkpoint(next: WorkspaceFile[], label: string) {
    const changes = next.filter(file => files.find(before => before.path === file.path)?.content !== file.content).map(file => ({ path: file.path, additions: file.content.split("\n").length, deletions: files.find(before => before.path === file.path)?.content.split("\n").length || 0 }));
    setFiles(next); setPending([]);
    setSnapshots(current => [...current, { id: crypto.randomUUID(), label, at: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }), files: next, changes }].slice(-15));
    const selection = next.find(file => file.path === selected) || next[0];
    if (selection) { setSelected(selection.path); setDraft(selection.content); }
  }
  const changes: FileChange[] = pending.map(file => {
    const before = files.find(item => item.path === file.path);
    return { id: file.path, path: file.path, status: before ? "modified" : "added", hunks: [{ id: "replacement", oldStart: 1, newStart: 1,
      lines: [...(before ? before.content.split("\n").map(text => ({ type: "remove" as const, text })) : []), ...file.content.split("\n").map(text => ({ type: "add" as const, text }))] }] };
  });
  function apply(selection: HunkSelection) {
    const accepted = pending.filter(file => selection[file.path]?.includes("replacement"));
    if (!accepted.length) { setNotice("Keep at least one file change before applying."); return; }
    const next = [...files.filter(file => !accepted.some(change => change.path === file.path)), ...accepted];
    if (!workspaceSchema.safeParse(next).success) { setNotice("The workspace supports up to four small files. Remove an unused file first."); return; }
    checkpoint(next, `Applied ${accepted.length} file change${accepted.length === 1 ? "" : "s"}`);
    setNotice("Changes applied to this browser workspace. Run JavaScript or open Preview to check them.");
  }

  async function send(message: ComposerMessage) {
    if (abort.current) return;
    if (currentFile && draft !== currentFile.content) { setNotice("Save your current file before asking the agent to change it."); return; }
    const controller = new AbortController(); abort.current = controller; started.current = Date.now(); setBusy(true); setPending([]);
    const replyId = crypto.randomUUID(), at = new Date().toISOString();
    const user: Turn = { id: crypto.randomUUID(), role: "user", raw: message.text, at, complete: true };
    setTurns(current => [...current, user, { id: replyId, role: "assistant", raw: "", at }]);
    const messages: { role: "user" | "assistant"; content: string }[] = [];
    for (let i = 0; i < turns.length - 1; i += 2) {
      const question = turns[i], answer = turns[i + 1];
      if (answer.complete && !answer.error && answer.raw) messages.push({ role: "user", content: question.raw }, { role: "assistant", content: answer.raw });
    }
    messages.push({ role: "user", content: message.text });
    let raw = "", finished = false, limited = false, failure = "";
    try {
      const response = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, signal: controller.signal,
        body: JSON.stringify({ messages: messages.slice(-9), workspace: files, mode: message.mode, approach: false }) });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        requestVisitorCheck(body);
        throw new Error(body.error || "The model could not respond.");
      }
      if (!response.body) throw new Error("No response stream.");
      const parser = new SSEParser(event => {
        if (event.data === "[DONE]") { finished = true; return; }
        const body = JSON.parse(event.data);
        if (body.error) { failure = typeof body.error === "string" ? body.error : "Inference failed."; return; }
        if (event.event === "meta") return;
        for (const choice of body.choices || []) {
          raw += choice.delta?.content || "";
          if (choice.finish_reason) finished = true;
          limited ||= choice.finish_reason === "length";
        }
        if (message.mode !== "act") setTurns(current => current.map(turn => turn.id === replyId ? { ...turn, raw } : turn));
      });
      const reader = response.body.getReader(), decoder = new TextDecoder();
      try { while (true) { const part = await reader.read(); if (part.done) break; parser.push(decoder.decode(part.value, { stream: true })); } parser.push(decoder.decode()); parser.finish(); }
      finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
      if (failure) throw new Error(failure);
      if (!finished || !raw.trim()) throw new Error("The reply did not finish. Try a smaller request.");
      if (message.mode === "act") {
        if (limited) throw new Error("The proposed change exceeded the model's reply limit. Ask for one smaller file change.");
        let decoded: unknown; try { decoded = decodeProposal(raw); } catch { throw new Error("The model did not return valid file changes. Try one small change to one file."); }
        const proposal = proposalSchema.safeParse(decoded);
        if (!proposal.success) throw new Error("The proposed file changes were invalid. No files were changed.");
        setPending(proposal.data.files); setTab("changes");
        raw = proposal.data.summary + "\n\nReview the proposed changes, then click Apply to update your browser workspace.";
        setNotice("Changes are ready for review. Your files have not changed yet.");
      } else setNotice(message.mode === "plan" ? "Plan ready. Switch to Act to request a small implementation." : "Answer ready.");
      setTurns(current => current.map(turn => turn.id === replyId ? { ...turn, raw, complete: true } : turn)); setOnline(true);
    } catch (error) {
      const text = controller.signal.aborted ? "Stopped. No file changes were applied." : error instanceof Error ? error.message : "The request failed.";
      setTurns(current => current.map(turn => turn.id === replyId ? { ...turn, raw: message.mode === "act" ? "" : raw, error: text } : turn)); setNotice(text);
    } finally { abort.current = null; setBusy(false); }
  }

  function run() {
    if (currentFile && draft !== currentFile.content) { setNotice("Save your file before running it."); return; }
    const code = files.filter(file => file.path.endsWith(".js")).map(file => file.content).join("\n;\n");
    if (!code.trim()) { setNotice("Import or create a .js file to run browser JavaScript."); return; }
    stopRun.current?.(); setTab("terminal");
    setTerminal({ command: "Run saved .js files in browser worker", cwd: "isolated browser workspace", lines: [], status: "running" });
    const began = performance.now(); let failed = false;
    stopRun.current = runJavaScript(code, (text, error) => {
      failed ||= error;
      const done = text === "Run finished." || text === "Run failed." || text.startsWith("Stopped after");
      setTerminal(current => ({ ...current, lines: [...current.lines, { text, stream: error ? "stderr" : "stdout" }], ...(done ? { status: failed ? "failed" : "success", exitCode: failed ? 1 : 0, durationMs: performance.now() - began } : {}) }));
    });
  }
  function download() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(files, null, 2)], { type: "application/json" }));
    const link = document.createElement("a"); link.href = url; link.download = "ccis-workspace.json"; link.click(); URL.revokeObjectURL(url);
  }
  const thread: ThreadMessage[] = turns.map(turn => ({ id: turn.id, role: turn.role, at: turn.at, streaming: busy && turn.id === turns.at(-1)?.id,
    content: turn.role === "user" ? <div className="user-message">{turn.raw}</div> : <><Answer raw={turn.raw} streaming={busy && turn.id === turns.at(-1)?.id} />{turn.error && <p className="reply-error" role="alert">{turn.error}</p>}</> }));

const workControls = <div className="work-controls">
    <div className="workspace-toolbar"><span className="workspace-label">Browser workspace · {online ? "Model connected" : "Model offline"}</span><div>
      <button disabled={busy} onClick={() => upload.current?.click()}><UploadSimple size={15} />Import files</button>
      <button onClick={download}><DownloadSimple size={15} />Download</button>
      <button onClick={run}><Play size={15} />Run JavaScript</button>
    </div><input ref={upload} type="file" multiple hidden accept=".html,.css,.js,.json,.md,.txt,.py,.ts,.tsx,.jsx" onChange={async event => {
      const picked = [...(event.target.files || [])]; event.target.value = "";
      try {
        if (picked.some(file => file.size > 24_000)) throw new Error("Keep each imported file under 24 KB.");
        let next: WorkspaceFile[];
        if (picked.length === 1 && picked[0].name === "ccis-workspace.json") next = workspaceSchema.parse(JSON.parse(await picked[0].text()));
        else { const incoming = await Promise.all(picked.map(async file => workspaceFileSchema.parse({ path: file.name, content: await file.text() }))); next = workspaceSchema.parse([...files.filter(file => !incoming.some(item => item.path === file.path)), ...incoming]); }
        if (!next.length) throw new Error("Import at least one file."); checkpoint(next, "Imported files"); setNotice("Files imported into this browser. They are sent to the model only when you ask a question.");
      } catch { setNotice("Import failed. Use up to four supported files, each under 12,000 characters, or a downloaded ccis-workspace.json."); }
    }} /></div>
    <div className="workspace-editor"><label htmlFor="workspace-file">File</label><select id="workspace-file" disabled={busy} value={selected} onChange={event => { if (draft !== currentFile?.content) { setNotice("Save the current file before switching files."); return; } const file = files.find(item => item.path === event.target.value)!; setSelected(file.path); setDraft(file.content); }}>{files.map(file => <option key={file.path}>{file.path}</option>)}</select>
      <button disabled={busy || draft === currentFile?.content} onClick={() => { if (draft.length > 12_000) { setNotice("Keep each file under 12,000 characters."); return; } checkpoint(files.map(file => file.path === selected ? { ...file, content: draft } : file), `Saved ${selected}`); setNotice("File saved in the browser workspace."); }}><FloppyDisk size={15} />Save file</button>
      <details><summary>Edit file</summary><textarea aria-label={`Edit ${selected}`} spellCheck={false} disabled={busy} value={draft} onChange={event => setDraft(event.target.value)} /></details>
    </div>
    <p className="workspace-notice" role="status">{notice}</p>
  </div>;

  if (!loaded) return <main className="loading-screen">Opening workspace…</main>;
  return <main className="mentor-app workspace-app">
    <div className="chat-screen"><CodingAgent headerActions={<ScreenActions workspace />} workControls={workControls} chatIntro={compose => <div className="agent-intro"><span className="assistant-logo"><img src="/codehub-mark.png" width="22" height="19" alt="CodeHub" /></span><h3>Work with your code</h3><p>Start with the files in this workspace, or import your own.</p><div className="agent-starters">
        <button onClick={() => compose("ask", "Walk me through the files in this workspace. Where does the page start?")}>Explain my files ↗</button>
        <button onClick={() => compose("plan", "Help me plan one improvement to the page. Break it into steps I can test.")}>Plan a change ↗</button>
        <button onClick={() => compose("act", "Draft an accessibility improvement for the current page that I can review before applying.")}>Draft an improvement ↗</button>
      </div></div>} status={busy ? "streaming" : "idle"} tab={tab} onTabChange={setTab} onSend={message => void send(message)} onStop={() => abort.current?.abort()}
      onApply={apply} onDiscard={() => { setPending([]); setNotice("Proposed changes discarded. Saved files are unchanged."); }}
      onRestore={checkpointItem => { if (busy) return; const index = snapshots.findIndex(item => item.id === checkpointItem.id); const snapshot = snapshots[index]; if (snapshot) { setFiles(snapshot.files); setSnapshots(current => current.slice(0, index + 1)); setPending([]); setSelected(snapshot.files[0].path); setDraft(snapshot.files[0].content); setNotice("Browser workspace restored."); } }}
      labels={{ noChanges: "Act drafts small file changes here. Review them before applying.", askForChange: "Ask about your files, plan a change, or build something small…", panes: { chat: "Chat", changes: "Changes", terminal: "Console", preview: "Preview" }, composer: { working: "Drafting…", followUp: "Write your next request…", shortcuts: "" } }}
      data={{ title: "Coding agent", repo: "Browser workspace", branch: "local workspace", model: "AI Mentor", user: { name: "You" }, messages: thread,
        activity: busy ? { label: "Waiting for AI Mentor", startedAt: started.current, status: "working" } : undefined,
        files: changes, terminal, checkpoints: snapshots.map(snapshot => ({ id: snapshot.id, label: snapshot.label, at: snapshot.at, files: snapshot.changes })),
        preview: { url: "Static HTML / CSS preview", content: <iframe title="Workspace preview" sandbox="" srcDoc={preview} className="workspace-preview" /> },
      }} /></div>
  </main>;
}
