"use client";
import { ArrowClockwise, Brain, BracketsCurly, Bug, Code, Copy, Lock, WarningCircle } from "@phosphor-icons/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { AIChat } from "@/components/ui/ai-chat";
import { Answer } from "./answer";
import { conversation, InferenceError, requestReply } from "@/lib/inference-client";
import { splitApproach } from "@/lib/chat";
import { ScreenActions, SidebarNavigation } from "./navigation";
import { requestVisitorCheck } from "@/lib/visitor-client";

const storedMessage = z.object({ id: z.string(), role: z.enum(["user", "assistant"]), raw: z.string().max(100_000), at: z.string().datetime(), state: z.enum(["complete", "streaming", "stopped", "error"]), error: z.string().optional() });
const storedChat = z.object({ id: z.string(), title: z.string().max(200), updatedAt: z.string().datetime(), pinned: z.boolean().optional(), messages: z.array(storedMessage).max(300) });
type Message = z.infer<typeof storedMessage>;
type Chat = z.infer<typeof storedChat>;
type Connection = { state: "checking" | "ready" | "offline" | "locked"; message: string; model?: string };
import { TracePlayer } from "./trace-player";
import { replaysFromAnswer, pythonExamples } from "@/lib/algorithm-trace";
const algorithmStarters = [
  { id: "sort", title: "Animate bubble sort", hint: "Compare and swap adjacent values.", icon: Code, prompt: "Write Python bubble sort and animate each comparison and swap for [4, 2, 3]." },
  { id: "merge", title: "Watch merge sort", hint: "Split a list and merge its halves.", icon: Code, prompt: "Show Python merge sort on [6, 2, 8, 3] with a replay and explain how the halves merge." },
  { id: "tree", title: "Traverse a tree", hint: "Visit nodes in preorder.", icon: BracketsCurly, prompt: "Write a Python preorder tree traversal using [8, 4, 12, 2, 6, 10, 14] in level order. Show each visit." },
  { id: "search", title: "Trace binary search", hint: "Follow the midpoint.", icon: BracketsCurly, prompt: "Write Python binary search and trace how it finds 8 in [1, 3, 5, 8, 12]." },
];
const starters = [
  { id: "shift", title: "Plan a program shift", hint: "Compare subjects and credits.", icon: BracketsCurly, prompt: "I'm shifting programs. Help me identify what to check with my adviser. Ask about my current program, destination and target semester." },
  { id: "debug", title: "Debug a piece of code", hint: "Find the problem and understand the fix.", icon: Bug, prompt: "Can you help me debug my code? Ask me for the code and error message first." },
  { id: "learn", title: "Understand a concept", hint: "Build an explanation from a small example.", icon: BracketsCurly, prompt: "Teach me how functions work in Python with a simple example and a practice question." },
  { id: "practice", title: "Practice programming", hint: "Work through a challenge, one step at a time.", icon: Code, prompt: "Give me a beginner programming exercise. Let me try before you show the solution." },
];
const createChat = (): Chat => ({ id: crypto.randomUUID(), title: "New chat", updatedAt: new Date().toISOString(), messages: [] });

export function MentorChat({ codespace = false }: { codespace?: boolean }) {
  const [pane, setPane] = useState<"chat" | "replay">("chat");
  const storage = codespace ? "ccis-codespace-chats-v1" : "ccis-mentor-chats-v1";
  const [chats, setChats] = useState<Chat[]>([]);
  const [activeId, setActiveId] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [approach, setApproach] = useState(true);
  const [connection, setConnection] = useState<Connection>({ state: "checking", message: "Checking model connection…" });
  const [notice, setNotice] = useState("");
  const [tokens, setTokens] = useState<number | null>(null);
  const [code, setCode] = useState("");
  const [unlocking, setUnlocking] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const checkId = useRef(0);
  const [manual, setManual] = useState(false);
  const [replayId, setReplayId] = useState("");
  const insertDraft = useRef<((prompt: string) => void) | null>(null);
  const replayPanel = useRef<HTMLElement>(null);
  const active = chats.find(chat => chat.id === activeId);

  const checkConnection = useCallback(async () => {
    const id = ++checkId.current;
    setConnection(previous => ({ ...previous, state: "checking", message: "Checking model connection…" }));
    try {
      const response = await fetch("/api/status", { cache: "no-store", signal: AbortSignal.timeout(8000) });
      if (!response.ok) { requestVisitorCheck(await response.json().catch(() => ({}))); throw new Error(); }
      const data = await response.json();
      if (!["ready", "offline", "locked"].includes(data.state)) throw new Error();
      if (id === checkId.current) setConnection(data);
    } catch { if (id === checkId.current) setConnection({ state: "offline", message: "Connection check failed. Try reconnecting." }); }
  }, []);

  useEffect(() => {
    let restored: Chat[] = [];
    try {
      const result = z.array(z.unknown()).safeParse(JSON.parse(localStorage.getItem(storage) || "[]"));
      if (result.success) restored = result.data.slice(0, 30).flatMap(value => { const item = storedChat.safeParse(value); return item.success ? [item.data] : []; }).map(chat => ({ ...chat, messages: chat.messages.map(message => message.state === "streaming" ? { ...message, state: "stopped" } : message) }));
    } catch { /* Storage can be disabled or contain an older format. */ }
    if (!restored.length) restored = [createChat()];
    setChats(restored); setActiveId(restored[0].id); setLoaded(true);
    void checkConnection();
    return () => abort.current?.abort();
  }, [checkConnection, storage]);

  useEffect(() => {
    if (!loaded) return;
    const save = () => {
    try { localStorage.setItem(storage, JSON.stringify(chats.slice(0, 30).map(chat => ({ ...chat, messages: chat.messages.slice(-300) })))); }
    catch { setNotice("Browser storage is full or unavailable. Export this chat to keep a copy."); }
    };
    if (!busy) { save(); return; }
    // Save the outgoing turn immediately, then coalesce token updates.
    if (chats.find(chat => chat.id === activeId)?.messages.at(-1)?.raw === "") save();
    const timer = setTimeout(save, 500);
    window.addEventListener("pagehide", save);
    return () => { clearTimeout(timer); window.removeEventListener("pagehide", save); };
  }, [chats, loaded, storage, busy, activeId]);

  function updateMessage(chatId: string, id: string, changes: Partial<Message>) {
    setChats(current => current.map(chat => chat.id === chatId ? { ...chat, messages: chat.messages.map(message => message.id === id ? { ...message, ...changes } : message) } : chat));
  }

  async function send(text: string, retry = false) {
    if (abort.current || !active || !text.trim()) return;
    if (connection.state === "locked") { setNotice("Enter the access code to start chatting."); return; }
    checkId.current++;
    setConnection(prev => prev.state === "checking" ? { state: "offline", message: "Reconnect to check availability." } : prev);
    setManual(false); setReplayId(""); setTokens(null);
    const chatId = active.id;
    const controller = new AbortController(); abort.current = controller; setBusy(true); setNotice("");
    const at = new Date().toISOString();
    const replyId = crypto.randomUUID();
    let previous = [...active.messages];
    // Retrying replaces the failed turn rather than duplicating the user message.
    if (retry) previous = previous.slice(0, -2);
    const user: Message = { id: crypto.randomUUID(), role: "user", raw: text.trim(), at, state: "complete" };
    const assistant: Message = { id: replyId, role: "assistant", raw: "", at, state: "streaming" };
    setChats(current => current.map(chat => chat.id === chatId ? { ...chat, title: chat.messages.length ? chat.title : text.trim().slice(0, 65), updatedAt: at, messages: [...previous, user, assistant] } : chat));
    const history = conversation(previous, user.raw);
    let raw = "";
    const started = performance.now();
    try {
      const result = await requestReply({ messages: history.messages, mode: codespace ? "codespace" : "chat", approach, workspace: [] }, controller.signal, text => {
        raw = text;
        updateMessage(chatId, replyId, { raw: text });
      });
      if (result.limited) setNotice("Reply limit reached. Ask the mentor to continue.");
      else if (history.trimmed || result.trimmed) setNotice("Older turns were omitted to fit the model's context.");
      updateMessage(chatId, replyId, { raw: result.raw, state: "complete" });
      setTokens(result.tokens);
      setConnection({ state: "ready", message: "Last reply in " + ((performance.now()-started)/1000).toFixed(1) + "s" });
    } catch (error) {
      if (controller.signal.aborted) updateMessage(chatId, replyId, { raw, state: "stopped" });
      else {
        const message = error instanceof Error ? error.message : "The request failed.";
        updateMessage(chatId, replyId, { raw, state: "error", error: message });
        if (error instanceof InferenceError && error.status === 401) setConnection({ state: "locked", message });
        else if (!(error instanceof InferenceError) || error.status >= 500) setConnection({ state: "offline", message });
        else setConnection(prev => prev.state === "checking" ? { state: "offline", message } : prev);
      }
    } finally { if (abort.current === controller) abort.current = null; setBusy(false); }
  }

  function newChat() {
    if (abort.current) return;
    if (active && !active.messages.length) { setManual(false); setPane("chat"); return; }
    setManual(false); setReplayId(""); setPane("chat");
    const chat = createChat(); setChats(current => [chat, ...current].slice(0, 30)); setActiveId(chat.id); setTokens(null); setNotice("");
  }
  async function exportChat() {
    if (!active?.messages.length) return;
    const text = active.messages.map(message => `## ${message.role === "user" ? "You" : "AI Mentor"}\n\n${message.raw}${message.error ? `\n\nError: ${message.error}` : ""}`).join("\n\n");
    const url = URL.createObjectURL(new Blob([text], { type: "text/markdown;charset=utf-8" }));
    const link = document.createElement("a"); link.href = url; link.download = "ccis-mentor-chat.md"; link.click(); URL.revokeObjectURL(url);
  }
  async function unlock(event: React.FormEvent) {
    event.preventDefault(); setUnlocking(true); setNotice("");
    try {
      const response = await fetch("/api/access", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) });
      if (!response.ok) { const body = await response.json(); requestVisitorCheck(body); throw new Error(body.error); }
      setCode(""); await checkConnection();
    } catch (error) { setNotice(error instanceof Error ? error.message : "Could not unlock the demo."); }
    finally { setUnlocking(false); }
  }

  const latest = active?.messages.at(-1);
  const examples = useMemo(() => codespace ? (active?.messages || []).flatMap((message, i, all) =>
    message.role === "assistant" && message.state === "complete" && pythonExamples(splitApproach(message.raw).answer).length > 0
      ? [{ id: message.id, prompt: all[i-1]?.raw || "", raw: message.raw, turn: (i+1)/2 }] : []).reverse() : [], [codespace, active?.messages]);
  const example = examples.find(item => item.id === (replayId || latest?.id));
  const traces = useMemo(() => example ? replaysFromAnswer(splitApproach(example.raw).answer, example.prompt) : [], [example?.raw, example?.prompt]);
  useEffect(() => { if (replayPanel.current) replayPanel.current.scrollTop = 0; }, [example?.id]);
  const replayHint = latest?.state === "error" ? "The reply failed. Retry the message to generate code for this replay."
    : busy ? "Waiting for the Python example to finish…"
    : example ? "This code is outside the replay player’s Python subset. Try a short function with up to 16 integers, a list-based tree or a simple loop."
    : examples.length ? "Choose a previous code example above to replay it."
    : latest ? "Ask for Python code with a small list and an example call."
    : "Ask the mentor for an algorithm or paste a Python example to replay it offline.";
  if (!loaded) return <main className="loading-screen" role="status">Opening AI Mentor…</main>;
  return <main className="mentor-app">
    {connection.state === "locked" ? <div className="access-screen"><Lock size={28} /><h1>AI Mentor demo</h1><p>Enter the access code shared by the demo owner.</p><form onSubmit={unlock}><label htmlFor="access-code">Access code</label><input id="access-code" type="password" autoComplete="current-password" value={code} onChange={event => setCode(event.target.value)} required /><button type="submit" disabled={unlocking}>{unlocking ? "Opening…" : "Open demo"}</button></form>{notice && <p role="alert">{notice}</p>}</div> : <>
      {notice && <div className="chat-notice" role="status">{notice}<button onClick={() => setNotice("")} aria-label="Dismiss notification">Dismiss</button></div>}
      {codespace && <div className="codespace-switch" role="group" aria-label="Codespace view">
        <button type="button" aria-pressed={pane === "chat"} onClick={() => setPane("chat")}>Chat &amp; code</button>
        <button type="button" aria-pressed={pane === "replay"} onClick={() => setPane("replay")}>Replay{!manual && traces.length > 0 && <span className="replay-ready">Ready</span>}</button>
      </div>}
      <div data-pane={pane} className={codespace ? "codespace-screen" : "chat-screen"}><AIChat insertDraft={insertDraft} className={codespace ? "codespace-chat" : undefined} codespace={codespace}
        headerActions={<ScreenActions codespace={codespace} />}
        sidebarNavigation={<SidebarNavigation codespace={codespace} />}
        composerTools={<button type="button" role="switch" aria-checked={approach} aria-label="Thinking" title="Include a short approach summary" className="thinking-switch" disabled={busy} onClick={() => setApproach(value => !value)}><Brain size={15} /><span>Thinking</span><span className="switch-track" aria-hidden="true"><span /></span></button>}
        sidebarFooter={<div className="sidebar-about"><span>Built for CCIS CodeHub</span><span>By Mark Renier B. Fostanes</span></div>}
        composerFooter={<div className="composer-options"><span className={`connection-status ${connection.state}`} title={connection.message} role="status"><span className="status-dot" />{busy ? "Responding…" : connection.state === "ready" ? "Connected" : connection.state === "checking" ? "Connecting…" : "Offline"}</span><button type="button" disabled={busy || connection.state === "checking"} onClick={() => void checkConnection()} aria-label="Reconnect to model" title="Reconnect"><ArrowClockwise size={14} /></button></div>}
        status={busy ? "streaming" : "idle"}
        data={{ conversations: chats.filter(chat => chat.messages.length).map(({ id, title, updatedAt, pinned }) => ({ id, title, updatedAt, pinned })), activeId,
          title: active?.title || "AI Mentor", model: "AI Mentor",
          user: { name: "You" }, starters: codespace ? algorithmStarters : starters, context: { limit: 2048, segments: tokens === null ? [] : [{ id: "last", label: "Last request", tokens, color: "var(--brand)" }] },
          messages: (active?.messages || []).map((message, index) => ({ id: message.id, role: message.role, at: message.at, streaming: message.state === "streaming", content: message.role === "user" ? <div className="user-message">{message.raw}</div> : <>
            <Answer raw={message.raw} streaming={message.state === "streaming"} />
            {message.state === "stopped" && <p className="stopped-message">Response stopped.</p>}
            {message.error && <div className="reply-error" role="alert"><WarningCircle size={17} /><span>{message.error}</span></div>}
            {(message.state === "error" || message.state === "stopped") && message.id === active?.messages.at(-1)?.id && <button className="text-button" disabled={busy} onClick={() => void send(active.messages.at(-2)?.raw || "", true)}>Retry message</button>}
            {(message.state === "error" || message.state === "stopped") &&
              <button className="text-button reuse-question" disabled={busy} onClick={() => insertDraft.current?.(active?.messages[index-1]?.raw || "")}>Add question to draft</button>}
            {message.state === "complete" && <button className="copy-answer" aria-label="Copy answer" onClick={async () => { try { await navigator.clipboard.writeText(splitApproach(message.raw).answer); setNotice("Answer copied."); } catch { setNotice("The browser could not copy the answer. Select and copy the text instead."); } }}><Copy size={14} />Copy</button>}
          </> })),
        }}
        labels={{ newChat: codespace ? "Codespace" : "AI Mentor", startersHeading: "Start with a question", placeholder: codespace ? "Describe an algorithm or paste your code…" : "Ask about your subjects or paste your code…", replyPlaceholder: "Ask a follow-up…", share: "Export chat", composer: { followUp: "Write your next message…", working: "Responding…", shortcuts: "", message: "Message AI Mentor" } }}
        onSend={text => {
          if (text.length > 12000) { setNotice("Keep your message at 12,000 characters or fewer. Your draft is still here."); return false; }
          if (abort.current) return false;
          void send(text);
        }} onStop={() => abort.current?.abort()} onNewChat={newChat}
        onShare={() => void exportChat()}
        onSelectConversation={chat => { if (!busy) { setManual(false); setReplayId(""); setPane("chat"); setActiveId(chat.id); setTokens(null); setNotice(""); } }}
        conversationActions={{
          onRename: (chat, title) => setChats(current => current.map(item => item.id === chat.id ? { ...item, title: title.slice(0, 200) } : item)),
          onPin: (chat, pinned) => setChats(current => current.map(item => item.id === chat.id ? { ...item, pinned } : item)),
          onDelete: chat => { if (busy) return; setChats(current => current.filter(item => item.id !== chat.id)); if (activeId === chat.id) { const next = createChat(); setChats(current => [next, ...current]); setActiveId(next.id); setTokens(null); setNotice(""); setManual(false); setReplayId(""); } },
        }}
      />{codespace && <aside ref={replayPanel} className="codespace-visual" aria-label="Algorithm replay">
        <header><h2>Algorithm replay</h2>
          <button type="button" className="replay-input-toggle" aria-expanded={manual} onClick={() => setManual(value => !value)}>{manual ? "Back to replies" : "Paste Python"}</button>
          {!manual && examples.length > 0 && <select aria-label="Replay source" value={example?.id || ""} onChange={event => setReplayId(event.target.value)}>
            {!examples.some(item => item.id === latest?.id) && <option value="">Latest reply</option>}
            {examples.map(item => <option key={item.id} value={item.id}>{item.turn} · {item.prompt.slice(0, 70)}</option>)}
          </select>}
        </header>
        {manual ? <LocalReplay key={activeId} /> : traces.length ? traces.map((trace,index) => <TracePlayer key={example?.id + ":" + index} trace={trace} />) : <div className="replay-empty" role="status"><Code size={28} aria-hidden="true" /><h3>No replay yet</h3><p>{replayHint}</p></div>}
      </aside>}</div>
    </>}
  </main>;
}

function LocalReplay() {
  const [source, setSource] = useState("");
  const [run, setRun] = useState<{ id: string; traces: ReturnType<typeof replaysFromAnswer> } | null>(null);
  const player = useRef<HTMLDivElement>(null);
  function trace() {
    const code = source.trimEnd();
    const fenced = code.trimStart().startsWith("```") ? code : "```python\n" + code + "\n```";
    const traces = replaysFromAnswer(fenced);
    setRun({ id: crypto.randomUUID(), traces });
    if (traces.length) requestAnimationFrame(() => player.current?.scrollIntoView({ block: "nearest" }));
  }
  return <div className="local-replay">
    <label htmlFor="local-python">Python code</label>
    <p>Runs in your browser, even when the model is offline. Use small integer lists and include an example call.</p>
    <textarea id="local-python" spellCheck={false} autoCapitalize="off" autoCorrect="off" value={source}
      onChange={event => { setSource(event.target.value); setRun(null); }} />
    <button type="button" onClick={trace} disabled={!source.trim() || source.length > 8000}>Build replay</button>
    {source.length > 8000 && <p role="alert">Use 8,000 characters or fewer.</p>}
    {run && !run.traces.length && <p role="alert">No steps to display. Try a loop that reads or changes a list of up to 16 integers. Imports and classes are unsupported.</p>}
    {run && run.traces.length > 0 && <div ref={player}>{run.traces.map((item, index) => <TracePlayer key={run.id + index} trace={item} />)}</div>}
  </div>;
}
