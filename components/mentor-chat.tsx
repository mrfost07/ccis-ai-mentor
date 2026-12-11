"use client";
import { ArrowClockwise, Brain, BracketsCurly, Bug, Code, Copy, Lock, WarningCircle } from "@phosphor-icons/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { AIChat } from "@/components/ui/ai-chat";
import { Answer } from "./answer";
import { SSEParser, splitApproach } from "@/lib/chat";
import { ScreenActions, SidebarNavigation } from "./navigation";
import { requestVisitorCheck } from "@/lib/visitor-client";

const storedMessage = z.object({ id: z.string(), role: z.enum(["user", "assistant"]), raw: z.string().max(100_000), at: z.string().datetime(), state: z.enum(["complete", "streaming", "stopped", "error"]), error: z.string().optional() });
const storedChat = z.object({ id: z.string(), title: z.string().max(200), updatedAt: z.string().datetime(), pinned: z.boolean().optional(), messages: z.array(storedMessage).max(300) });
type Message = z.infer<typeof storedMessage>;
type Chat = z.infer<typeof storedChat>;
type Connection = { state: "checking" | "ready" | "offline" | "locked"; message: string; model?: string };
import { TracePlayer } from "./trace-player";
import { replaysFromAnswer } from "@/lib/algorithm-trace";
const algorithmStarters = [
  { id: "sort", title: "Animate bubble sort", hint: "Compare and swap adjacent values.", icon: Code, prompt: "Write Python bubble sort and animate each comparison and swap for [4, 2, 3]." },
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
  const active = chats.find(chat => chat.id === activeId);

  const checkConnection = useCallback(async () => {
    setConnection(previous => ({ ...previous, state: "checking", message: "Checking model connection…" }));
    try {
      const response = await fetch("/api/status", { cache: "no-store", signal: AbortSignal.timeout(8000) });
      if (!response.ok) { requestVisitorCheck(await response.json().catch(() => ({}))); throw new Error(); }
      const data = await response.json();
      if (!["ready", "offline", "locked"].includes(data.state)) throw new Error();
      setConnection(data);
    } catch { setConnection({ state: "offline", message: "Connection check failed. Try reconnecting." }); }
  }, []);

  useEffect(() => {
    let restored: Chat[] = [];
    try {
      const result = z.array(storedChat).max(30).safeParse(JSON.parse(localStorage.getItem(storage) || "[]"));
      if (result.success) restored = result.data.map(chat => ({ ...chat, messages: chat.messages.map(message => message.state === "streaming" ? { ...message, state: "stopped" } : message) }));
    } catch { /* Storage can be disabled or contain an older format. */ }
    if (!restored.length) restored = [createChat()];
    setChats(restored); setActiveId(restored[0].id); setLoaded(true);
    void checkConnection();
    return () => abort.current?.abort();
  }, [checkConnection, storage]);

  useEffect(() => {
    if (!loaded) return;
    try { localStorage.setItem(storage, JSON.stringify(chats.slice(0, 30).map(chat => ({ ...chat, messages: chat.messages.slice(-300) })))); }
    catch { setNotice("Browser storage is full or unavailable. Export this chat to keep a copy."); }
  }, [chats, loaded, storage]);

  function updateMessage(chatId: string, id: string, changes: Partial<Message>) {
    setChats(current => current.map(chat => chat.id === chatId ? { ...chat, messages: chat.messages.map(message => message.id === id ? { ...message, ...changes } : message) } : chat));
  }

  async function send(text: string, retry = false) {
    if (abort.current || !active || !text.trim()) return;
    if (connection.state === "locked") { setNotice("Enter the access code to start chatting."); return; }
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
    // Failed replies have no answer to send, but the student's next question
    // can still refer to an unanswered question. Keep adjacent user turns together.
    const messages: { role: "user" | "assistant"; content: string }[] = [];
    let pending: string[] = [];
    const userContent = () => pending.join("\n\n").slice(-12_000);
    for (let i = 0; i < previous.length - 1; i += 2) {
      const question = previous[i], answer = previous[i + 1];
      if (question.role !== "user") continue;
      if (pending.at(-1) !== question.raw) pending.push(question.raw);
      if (answer.role === "assistant" && answer.state === "complete" && answer.raw.trim()) {
        messages.push({ role: "user", content: userContent() }, { role: "assistant", content: answer.raw });
        pending = [];
      }
    }
    if (pending.at(-1) !== user.raw) pending.push(user.raw);
    messages.push({ role: "user", content: userContent() });
    let raw = "", reasoning = "", content = "", finished = false;
    let streamError: string | null = null;
    let completionTokens = 0, inputTokens = 0;
    const started = performance.now(); let first: number | null = null;
    try {
      const response = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ messages: messages.slice(-31), mode: codespace ? "codespace" : "chat", approach }), signal: controller.signal });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        requestVisitorCheck(body);
        if (response.status === 401) setConnection({ state: "locked", message: "Enter the demo access code." });
        throw new Error(body.error || "The model could not respond. Try reconnecting.");
      }
      if (!response.body) throw new Error("The browser could not open the response stream.");
      const parser = new SSEParser(event => {
        if (event.data === "[DONE]") { finished = true; return; }
        const body = JSON.parse(event.data);
        if (event.event === "error" || body.error) { streamError = typeof body.error === "string" ? body.error : "The model returned an error."; return; }
        if (event.event === "meta") {
          inputTokens = body.inputTokens; setTokens(inputTokens);
          if (body.trimmed) setNotice("Earlier turns were left out of this request to fit the model's context.");
          return;
        }
        if (body.usage?.completion_tokens) completionTokens = body.usage.completion_tokens;
        for (const choice of body.choices || []) {
          const delta = choice.delta || {};
          content += delta.content || "";
          reasoning += delta.reasoning_content || delta.reasoning || "";
          if (choice.finish_reason === "length") setNotice("The reply reached its length limit. Ask the mentor to continue if needed.");
          if (choice.finish_reason) finished = true;
        }
        raw = (reasoning ? `<think>${reasoning}</think>` : "") + content;
        if (raw) {
          if (first === null) first = (performance.now() - started) / 1000;
          updateMessage(chatId, replyId, { raw });
        }
      });
      const reader = response.body.getReader(); const decoder = new TextDecoder();
      try {
        while (true) { const part = await reader.read(); if (part.done) break; parser.push(decoder.decode(part.value, { stream: true })); }
        parser.push(decoder.decode()); parser.finish();
      } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
      if (streamError) throw new Error(streamError);
      if (!finished) throw new Error("The connection ended before the reply finished. You can retry this message.");
      if (!raw.trim()) throw new Error("The model returned an empty answer. Try again with a shorter message.");
      updateMessage(chatId, replyId, { raw, state: "complete" });
      setTokens(inputTokens + completionTokens);
      setConnection(previous => ({ ...previous, state: "ready", message: `First text ${first?.toFixed(2) || "—"}s · Reply ${((performance.now() - started)/1000).toFixed(2)}s` }));
    } catch (error) {
      if (controller.signal.aborted) updateMessage(chatId, replyId, { raw, state: "stopped" });
      else { const message = error instanceof Error ? error.message : "The request failed."; updateMessage(chatId, replyId, { raw, state: "error", error: message }); }
    } finally { if (abort.current === controller) abort.current = null; setBusy(false); }
  }

  function newChat() {
    if (abort.current) return;
    if (active && !active.messages.length) return;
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
  const answer = codespace && latest?.role === "assistant" && (latest.state === "complete" || latest.state === "streaming") ? splitApproach(latest.raw).answer : "";
  const prompt = active?.messages.at(-2)?.raw;
  const traces = useMemo(() => replaysFromAnswer(answer, prompt), [answer, prompt]);
  const replayHint = latest?.state === "error" ? "The reply failed. Retry the message to generate code for this replay."
    : busy ? "Waiting for a complete Python example..."
    : latest ? "This reply has no supported replay. Ask for a short Python loop with a small list and an example call."
    : "Ask the mentor for an algorithm. Its example run will appear here.";
  if (!loaded) return <main className="loading-screen" role="status">Opening AI Mentor…</main>;
  return <main className="mentor-app">
    {connection.state === "locked" ? <div className="access-screen"><Lock size={28} /><h1>AI Mentor demo</h1><p>Enter the access code shared by the demo owner.</p><form onSubmit={unlock}><label htmlFor="access-code">Access code</label><input id="access-code" type="password" autoComplete="current-password" value={code} onChange={event => setCode(event.target.value)} required /><button type="submit" disabled={unlocking}>{unlocking ? "Opening…" : "Open demo"}</button></form>{notice && <p role="alert">{notice}</p>}</div> : <>
      {notice && <div className="chat-notice" role="status">{notice}<button onClick={() => setNotice("")} aria-label="Dismiss notification">Dismiss</button></div>}
      {codespace && <div className="codespace-switch" role="group" aria-label="Codespace view">
        <button type="button" aria-pressed={pane === "chat"} onClick={() => setPane("chat")}>Chat &amp; code</button>
        <button type="button" aria-pressed={pane === "replay"} onClick={() => setPane("replay")}>Replay{traces.length > 0 && <span className="replay-ready">Ready</span>}</button>
      </div>}
      <div data-pane={pane} className={codespace ? "codespace-screen" : "chat-screen"}><AIChat className={codespace ? "codespace-chat" : undefined} codespace={codespace}
        headerActions={<ScreenActions codespace={codespace} />}
        sidebarNavigation={<SidebarNavigation codespace={codespace} />}
        composerTools={<button type="button" role="switch" aria-checked={approach} aria-label="Thinking" title="Include a short approach summary" className="thinking-switch" disabled={busy} onClick={() => setApproach(value => !value)}><Brain size={15} /><span>Thinking</span><span className="switch-track" aria-hidden="true"><span /></span></button>}
        sidebarFooter={<div className="sidebar-about"><span>Built for CCIS CodeHub</span><span>By Mark Renier B. Fostanes</span></div>}
        composerFooter={<div className="composer-options"><span className={`connection-status ${connection.state}`} title={connection.message} role="status"><span className="status-dot" />{busy ? "Responding…" : connection.state === "ready" ? "Connected" : connection.state === "checking" ? "Connecting…" : "Offline"}</span><button type="button" disabled={busy || connection.state === "checking"} onClick={() => void checkConnection()} aria-label="Reconnect to model" title="Reconnect"><ArrowClockwise size={14} /></button></div>}
        status={busy ? "streaming" : "idle"}
        data={{ conversations: chats.filter(chat => chat.messages.length).map(({ id, title, updatedAt, pinned }) => ({ id, title, updatedAt, pinned })), activeId,
          title: active?.title || "AI Mentor", model: "AI Mentor",
          user: { name: "You" }, starters: codespace ? algorithmStarters : starters, context: { limit: 2048, segments: tokens === null ? [] : [{ id: "last", label: "Last request", tokens, color: "var(--brand)" }] },
          messages: (active?.messages || []).map(message => ({ id: message.id, role: message.role, at: message.at, streaming: message.state === "streaming", content: message.role === "user" ? <div className="user-message">{message.raw}</div> : <>
            <Answer raw={message.raw} streaming={message.state === "streaming"} />
            {message.state === "stopped" && <p className="stopped-message">Response stopped.{!message.raw && " Send another message to try again."}</p>}
            {message.error && <div className="reply-error" role="alert"><WarningCircle size={17} /><span>{message.error}</span></div>}
            {(message.state === "error" || message.state === "stopped") && message.id === active?.messages.at(-1)?.id && <button className="text-button" disabled={busy} onClick={() => void send(active.messages.at(-2)?.raw || "", true)}>Retry message</button>}
            {message.state === "complete" && <button className="copy-answer" aria-label="Copy answer" onClick={async () => { try { await navigator.clipboard.writeText(splitApproach(message.raw).answer); setNotice("Answer copied."); } catch { setNotice("The browser could not copy the answer. Select and copy the text instead."); } }}><Copy size={14} />Copy</button>}
          </> })),
        }}
        labels={{ newChat: codespace ? "Codespace" : "AI Mentor", startersHeading: "Start with a question", placeholder: codespace ? "Describe an algorithm or paste your code…" : "Ask about your subjects or paste your code…", replyPlaceholder: "Ask a follow-up…", share: "Export chat", composer: { followUp: "Write your next message…", working: "Responding…", shortcuts: "", message: "Message AI Mentor" } }}
        onSend={text => void send(text)} onStop={() => abort.current?.abort()} onNewChat={newChat}
        onShare={() => void exportChat()}
        onSelectConversation={chat => { if (!busy) { setActiveId(chat.id); setTokens(null); setNotice(""); } }}
        conversationActions={{
          onRename: (chat, title) => setChats(current => current.map(item => item.id === chat.id ? { ...item, title: title.slice(0, 200) } : item)),
          onPin: (chat, pinned) => setChats(current => current.map(item => item.id === chat.id ? { ...item, pinned } : item)),
          onDelete: chat => { if (busy) return; setChats(current => current.filter(item => item.id !== chat.id)); if (activeId === chat.id) { const next = createChat(); setChats(current => [next, ...current]); setActiveId(next.id); } },
        }}
      />{codespace && <aside className="codespace-visual" aria-label="Algorithm replay">
        <header><h2>Algorithm replay</h2></header>
        {traces.length ? traces.map((trace,index) => <TracePlayer key={latest?.id + ":" + index} trace={trace} />) : <div className="replay-empty" role="status"><Code size={28} aria-hidden="true" /><h3>No replay yet</h3><p>{replayHint}</p></div>}
      </aside>}</div>
    </>}
  </main>;
}
