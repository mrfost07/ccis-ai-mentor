"use client";
import { requestVisitorCheck } from "@/lib/visitor-client";
import { Code, DownloadSimple, FloppyDisk, Play, UploadSimple } from "@phosphor-icons/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CodingAgent, type WorkTab } from "./ui/coding-agent";
import type { ComposerMessage } from "./ui/agent-composer";
import type { ThreadMessage } from "./ui/chat-thread";
import type { FileChange, HunkSelection } from "./ui/file-changes";
import type { TerminalRun } from "./ui/terminal-output";
import { Answer } from "./answer";
import { ScreenActions } from "./navigation";
import { decodeProposal, proposalSchema, workspaceFileSchema } from "@/lib/chat";
import { conversation, InferenceError, requestReply } from "@/lib/inference-client";
import { restoreFiles, importFiles, mergeFiles, previewDocument, runJavaScript, workspaceSchema, type WorkspaceFile } from "@/lib/workspace";

type Turn = { id: string; role: "user" | "assistant"; raw: string; at: string; complete?: boolean; error?: string };
type Snapshot = { id: string; label: string; at: string; files: WorkspaceFile[]; changes: { path: string; additions: number; deletions: number }[] };
export function MentorWorkspace() {
  const [files, setFiles] = useState<WorkspaceFile[]>([]);
  const [selected, setSelected] = useState("");
  const [draft, setDraft] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [pending, setPending] = useState<WorkspaceFile[]>([]);
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<WorkTab>("changes");
  const [notice, setNotice] = useState("");
  const [online, setOnline] = useState<boolean | null>(null);
  const [single, setSingle] = useState(false);
  const [importing, setImporting] = useState(false);
  const [warning, setWarning] = useState("");
  const [retry, setRetry] = useState<ComposerMessage | null>(null);
  const checkId = useRef(0);
  const [terminal, setTerminal] = useState<TerminalRun | null>(null);
  const abort = useRef<AbortController | null>(null);
  const stopRun = useRef<(() => void) | null>(null);
  const upload = useRef<HTMLInputElement>(null);
  const started = useRef(0);
  const currentFile = files.find(file => file.path === selected);
  const preview = useMemo(() => loaded ? previewDocument(files, selected) : "", [files, loaded, selected]);

  const dirty = !!currentFile && draft !== currentFile.content;
  const hasJS = files.some(file => file.path.endsWith(".js") && file.content.trim());
  const checkConnection = useCallback(async () => {
    const id = ++checkId.current;
    setOnline(null);
    try {
      const response = await fetch("/api/status", { signal: AbortSignal.timeout(10000), cache: "no-store" });
      const data = await response.json();
      if (id !== checkId.current) return;
      requestVisitorCheck(data);
      setOnline(data.state === "ready");
      if (data.state === "locked") setWarning("Open Chat and enter the demo access code, then return here.");
    } catch { if (id === checkId.current) setOnline(false); }
  }, []);
  useEffect(() => {
    if (!dirty && !pending.length) return;
    const guard = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [dirty, pending.length]);
  useEffect(() => {
    let restored: WorkspaceFile[] = [];
    try { restored = restoreFiles(localStorage.getItem("ccis-workspace-v1")); } catch { /* Private browsing can disable storage. */ }
    setFiles(restored); setSelected(restored[0]?.path ?? ""); setDraft(restored[0]?.content ?? "");
    setSnapshots([{ id: crypto.randomUUID(), label: "Workspace opened", at: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }), files: restored, changes: [] }]);
    setLoaded(true);
    void checkConnection();
    return () => { abort.current?.abort(); stopRun.current?.(); };
  }, [checkConnection]);
  useEffect(() => {

    if (!loaded) return;
    try { localStorage.setItem("ccis-workspace-v1", JSON.stringify(files)); } catch { setNotice("Browser storage is unavailable. Download your workspace to keep it."); }
  }, [files, loaded]);

  function checkpoint(next: WorkspaceFile[], label: string, focus = selected) {
    setWarning("");
    const changes = next.filter(file => files.find(before => before.path === file.path)?.content !== file.content).map(file => ({ path: file.path, additions: file.content.split("\n").length, deletions: files.find(before => before.path === file.path)?.content.split("\n").length || 0 }));
    for (const file of files) if (!next.some(item => item.path === file.path))
      changes.push({ path: file.path, additions: 0, deletions: file.content.split("\n").length });
    stopRun.current?.(); setTerminal(null);
    setFiles(next); setPending([]);
    setSnapshots(current => [...current, { id: crypto.randomUUID(), label, at: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }), files: next, changes }].slice(-15));
    const selection = next.find(file => file.path === focus) || next[0];
    setSelected(selection?.path ?? ""); setDraft(selection?.content ?? "");
    if (!selection) setSingle(false);
  }
  const changes: FileChange[] = pending.map(file => {
    const before = files.find(item => item.path === file.path);
    return { id: file.path, path: file.path, status: before ? "modified" : "added", hunks: [{ id: "replacement", oldStart: 1, newStart: 1,
      lines: [...(before ? before.content.split("\n").map(text => ({ type: "remove" as const, text })) : []), ...file.content.split("\n").map(text => ({ type: "add" as const, text }))] }] };
  });
  function apply(selection: HunkSelection) {
    const accepted = pending.filter(file => selection[file.path]?.includes("replacement"));
    if (!accepted.length) { setNotice("Keep at least one file change before applying."); return; }
    const next = mergeFiles(files, accepted);
    if (!workspaceSchema.safeParse(next).success) { setNotice("The workspace supports up to four small files. Select fewer changes, or discard and remove an unused file."); return; }
    checkpoint(next, `Applied ${accepted.length} file change${accepted.length === 1 ? "" : "s"}`, accepted[0].path);
    setNotice("Changes applied to this browser workspace. Run JavaScript or open Preview to check them.");
  }

  function submit(message: ComposerMessage, again = false) {
    const reason = importing ? "Wait for the import to finish." : pending.length ? "Review and apply or discard the proposed changes in Changes before sending another request."
      : dirty ? "Save or undo your file edits in Changes before sending."
      : message.text.length > 12000 ? "Shorten your request to 12,000 characters." : "";
    if (reason) { setWarning(reason); return false; }
    if (abort.current) return false;
    void send(message, again);
  }
  async function send(message: ComposerMessage, again: boolean) {
    checkId.current++; setOnline(value => value ?? false);
    setWarning(""); setRetry(null);
    const controller = new AbortController(); abort.current = controller; started.current = Date.now(); setBusy(true);
    const replyId = crypto.randomUUID(), at = new Date().toISOString();
    const user: Turn = { id: crypto.randomUUID(), role: "user", raw: message.text, at, complete: true };
    const previous = again ? turns.slice(0, -2) : turns;
    setTurns([...previous, user, { id: replyId, role: "assistant", raw: "", at }]);
    const history = conversation(single ? [] : previous, message.text);
    let raw = "";
    try {
      const result = await requestReply({ messages: history.messages, workspace: single && currentFile ? [currentFile] : files,
        mode: message.mode, approach: false }, controller.signal, text => {
        if (message.mode === "act") return;
        raw = text;
        setTurns(current => current.map(turn => turn.id === replyId ? { ...turn, raw: text } : turn));
      });
      raw = result.raw;
      const limited = result.limited;
      setOnline(true);
      if (message.mode === "act") {
        if (limited) throw new Error("The proposed change exceeded the model's reply limit. Ask for one smaller file change.");
        let decoded: unknown; try { decoded = decodeProposal(raw); } catch { throw new Error("The model did not return valid file changes. Try one small change to one file."); }
        const proposal = proposalSchema.safeParse(decoded);
        if (!proposal.success) throw new Error("The proposed file changes were invalid. No files were changed.");
        if (single && proposal.data.files.some(file => file.path !== selected))
          throw new Error("The proposal touched a different file. Retry or uncheck selected file only.");
        const edits = proposal.data.files.filter(file => !files.some(old => old.path === file.path && old.content === file.content));
        if (!edits.length) throw new Error("The agent returned identical files. Try describing one specific change.");
        if (!edits.some(edit => files.length < 4 || files.some(old => old.path === edit.path)))
          throw new Error("No space for new files. Remove one file or request a change to an existing file.");
        setPending(edits); setTab("changes");
        raw = proposal.data.summary + "\n\nReview the proposed changes, then click Apply to update your browser workspace.";
        setNotice("Changes are ready for review. Your files have not changed yet.");
      } else setNotice(limited ? "Answer reached the reply limit. Ask the agent to continue." : message.mode === "plan" ? "Plan ready. Switch to Act to request a small implementation." : "Answer ready.");
      setTurns(current => current.map(turn => turn.id === replyId ? { ...turn, raw, complete: true } : turn));
    } catch (error) {
      setRetry(message);
      if (error instanceof InferenceError && (error.status >= 500 || error.status === 401)) setOnline(false);
      const text = controller.signal.aborted ? "Stopped. No file changes were applied." : error instanceof Error ? error.message : "The request failed.";
      setTurns(current => current.map(turn => turn.id === replyId ? { ...turn, raw: message.mode === "act" ? "" : raw, error: text } : turn)); setNotice(text);
    } finally { abort.current = null; setBusy(false); }
  }

  function run() {
    if (currentFile && draft !== currentFile.content) { setNotice("Save your file before running it."); return; }
    const code = files.filter(file => file.path.endsWith(".js")).map(file => file.content).join("\n;\n");
    if (!code.trim()) { setNotice("Import or create a .js file to run browser JavaScript."); return; }
    stopRun.current?.(); setTab("terminal");
    setTerminal({ command: "Run saved JavaScript", cwd: "isolated browser workspace", lines: [], status: "running" });
    const began = performance.now(); let failed = false;
    stopRun.current = runJavaScript(code, (text, error, done) => {
      failed ||= error;

      setTerminal(current => current && ({ ...current, lines: [...current.lines, { text, stream: error ? "stderr" : "stdout" }], ...(done ? { status: failed ? "failed" : "success", exitCode: failed ? 1 : 0, durationMs: performance.now() - began } : {}) }));
    });
  }
  function download() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(files, null, 2)], { type: "application/json" }));
    const link = document.createElement("a"); link.href = url; link.download = "ccis-workspace.json"; link.click(); URL.revokeObjectURL(url);
  }
  const thread: ThreadMessage[] = turns.map(turn => ({ id: turn.id, role: turn.role, at: turn.at, streaming: busy && turn.id === turns.at(-1)?.id,
    content: turn.role === "user" ? <div className="user-message">{turn.raw}</div> : <><Answer raw={turn.raw} streaming={busy && turn.id === turns.at(-1)?.id} />{turn.error && <p className="reply-error" role="alert">{turn.error}</p>}{turn.error && retry && turn.id === turns.at(-1)?.id && <button className="text-button" disabled={busy} onClick={() => submit(retry, true)}>Retry request</button>}</> }));

const workControls = <div className="work-controls">
    <fieldset disabled={importing} className="workspace-files" data-empty={!files.length}><div className="workspace-toolbar"><button type="button" disabled={busy || online === null} onClick={checkConnection} title="Reconnect to model" aria-label="Reconnect to model"><span className={"connection-status " + (online ? "ready" : "offline")}><span className="status-dot" />{online === null ? "Connecting…" : online ? "Connected" : "Offline"}</span> ↻</button><div>
      <button disabled={busy || dirty || !!pending.length} onClick={() => upload.current?.click()}><UploadSimple size={15} />Import files</button>
      {!!files.length && <><button disabled={dirty} onClick={download}><DownloadSimple size={15} />Download</button>
      <button disabled={!hasJS || dirty} onClick={run}><Play size={15} />Run JavaScript</button></>}
    </div><input ref={upload} type="file" multiple hidden accept=".html,.css,.js,.json,.md,.txt,.py,.ts,.tsx,.jsx" onChange={async event => {
      const picked = [...(event.target.files || [])]; event.target.value = "";
      if (!picked.length) return;
      setImporting(true);
      try {
        const next = await importFiles(files, picked);
        if (!next.length) throw new Error("Import at least one file."); checkpoint(next, "Imported files"); setNotice("Files imported into this browser. They are sent to the model only when you ask a question.");
      } catch { setNotice("Import failed. Use up to four supported files, each under 12,000 characters, or a downloaded ccis-workspace.json."); }
      finally { setImporting(false); }
    }} /></div>
    <div className="workspace-editor">{currentFile && <><label htmlFor="workspace-file">File</label><select id="workspace-file" disabled={busy} value={selected} onChange={event => { if (draft !== currentFile?.content) { setNotice("Save the current file before switching files."); return; } const file = files.find(item => item.path === event.target.value)!; setSelected(file.path); setDraft(file.content); }}>{files.map(file => <option key={file.path}>{file.path}</option>)}</select>
      <button disabled={busy || draft === currentFile?.content} onClick={() => { if (draft.length > 12_000) { setNotice("Keep each file under 12,000 characters."); return; } checkpoint(files.map(file => file.path === selected ? { ...file, content: draft } : file), `Saved ${selected}`); setNotice("File saved in the browser workspace."); }}><FloppyDisk size={15} />Save file</button>
      {dirty && <button disabled={busy} onClick={() => { setDraft(currentFile?.content || ""); setWarning(""); }}>Undo edits</button>}</>}
      <button disabled={busy || dirty || !!pending.length || files.length >= 4} onClick={() => {
        const path = window.prompt("New file name, including extension")?.trim();
        if (!path) return;
        const next = workspaceSchema.safeParse([...files, { path, content: "" }]);
        if (!workspaceFileSchema.safeParse({ path, content: "" }).success || !next.success) { setNotice("Use a unique file name with a supported extension, such as style.css."); return; }
        checkpoint(next.data, "Created " + path, path); setNotice("File created. Open Edit file to add content.");
      }}>New file</button>
      {currentFile && <><button disabled={busy || dirty || !!pending.length} onClick={() => {
        if (!window.confirm("Remove " + selected + " from this workspace?")) return;
        checkpoint(files.filter(file => file.path !== selected), "Removed " + selected); setNotice("File removed. Use checkpoints to restore it.");
      }}>Remove</button>
      <details><summary>Edit file</summary><textarea aria-label={`Edit ${selected}`} spellCheck={false} disabled={busy || !!pending.length} value={draft} onChange={event => setDraft(event.target.value)} /></details></>}
    </div>
    {currentFile && <label className="workspace-scope"><input type="checkbox" checked={single} disabled={busy || !!pending.length} onChange={event => setSingle(event.target.checked)} />{single ? "Only " + selected + " · fresh request without chat history" : "Send selected file only"}</label>}
    </fieldset>{(importing || notice) && <p className="workspace-notice" role="status">{importing ? "Importing files…" : notice}</p>}
  </div>;

  if (!loaded) return <main className="loading-screen">Opening workspace…</main>;
  return <main className="mentor-app workspace-app">
    {warning && <div className="chat-notice" role="alert">{warning}<button onClick={() => setWarning("")}>Dismiss</button></div>}
    <div className="chat-screen"><CodingAgent headerActions={<ScreenActions workspace unsaved={dirty || pending.length > 0 || busy} />} workControls={workControls} chatIntro={compose => <div className="agent-intro"><span className="assistant-logo"><img src="/codehub-mark.png" width="22" height="19" alt="CodeHub" /></span><h3>Work with your code</h3><p>{files.length ? "Ask about your files or describe a change." : "Describe what you want to build, or import files from your device."}</p><div className="agent-starters">
        {!files.length ? <>
          <button onClick={() => compose("act", "Create a small, accessible HTML page with a heading and a short introduction in index.html.")}>Create a page ↗</button>
          <button onClick={() => compose("plan", "Help me plan a small programming project. Ask about my goals first.")}>Plan a project ↗</button>
          <button disabled={busy || importing || !!pending.length} onClick={() => upload.current?.click()}>Import into workspace</button>
        </> : <>
        <button onClick={() => compose("ask", "Walk me through the files in this workspace. Where does the page start?")}>Explain my files ↗</button>
        <button onClick={() => compose("plan", "Help me plan one improvement to the page. Break it into steps I can test.")}>Plan a change ↗</button>
        <button onClick={() => compose("act", "Draft an accessibility improvement for the current page that I can review before applying.")}>Draft an improvement ↗</button></>}
      </div></div>} status={busy ? "streaming" : "idle"} tab={tab} onTabChange={setTab} onSend={message => submit(message)} onStop={() => abort.current?.abort()}
      onApply={apply} onDiscard={() => { setWarning(""); setPending([]); setNotice("Proposed changes discarded. Saved files are unchanged."); }}
      onRestore={checkpointItem => { if (busy || dirty || pending.length || importing) { setNotice("Finish your request, save edits and resolve proposals before restoring."); return; } const index = snapshots.findIndex(item => item.id === checkpointItem.id); const snapshot = snapshots[index]; if (snapshot) { stopRun.current?.(); setTerminal(null); setFiles(snapshot.files); setSnapshots(current => current.slice(0, index + 1)); setPending([]); setSelected(snapshot.files[0]?.path ?? ""); setDraft(snapshot.files[0]?.content ?? ""); if (!snapshot.files.length) setSingle(false); setNotice("Browser workspace restored."); } }}
      labels={{ noChanges: "Act drafts small file changes here. Review them before applying.", askForChange: "Ask about your files, plan a change, or build something small…", panes: { chat: "Chat", changes: "Changes", terminal: "Console", preview: "Preview" }, composer: { working: "Drafting…", followUp: "Write your next request…", shortcuts: "" } }}
      data={{ title: "Coding agent", repo: "Browser workspace", branch: "local workspace", model: "AI Mentor", user: { name: "You" }, messages: thread,
        activity: busy ? { label: "Waiting for AI Mentor", startedAt: started.current, status: "working" } : undefined,
        files: changes, terminal, checkpoints: snapshots.map(snapshot => ({ id: snapshot.id, label: snapshot.label, at: snapshot.at, files: snapshot.changes })),
        preview: { url: "Static HTML / CSS preview", content: preview
          ? <iframe title="Workspace preview" sandbox="" srcDoc={preview} className="workspace-preview" />
          : <div className="workspace-empty"><Code size={28} /><h3>No preview yet</h3><p>Save or import an HTML file, or apply an HTML change from the agent.</p></div> },
      }} /></div>
  </main>;
}
