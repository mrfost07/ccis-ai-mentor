import { SSEParser, splitApproach, type ChatInput } from "./chat";
import { requestVisitorCheck } from "./visitor-client";

type Messages = ChatInput["messages"];
export function conversation(history: { role: string; raw: string; state?: string; complete?: boolean }[], question: string) {
  const messages: Messages = [{ role: "user", content: question }];
  let length = question.length, trimmed = false;
  for (let i = history.length - 1; i > 0; i -= 2) {
    const answer = history[i], user = history[i - 1];
    if (user.role !== "user" || answer.role !== "assistant" || !(answer.complete || answer.state === "complete")) continue;
    const content = splitApproach(answer.raw).answer;
    if (!content || !user.raw.trim()) continue;
    length += content.length + user.raw.length;
    if (length > 48000 || messages.length >= 31 || content.length > 12000 || user.raw.length > 12000) {
      trimmed = true;
      break;
    }
    messages.unshift({ role: "user", content: user.raw }, { role: "assistant", content });
  }
  return { messages, trimmed };
}

export class InferenceError extends Error {
  constructor(message: string, public status = 503) { super(message); }
}

export async function requestReply(body: ChatInput, stop: AbortSignal, onText: (raw: string) => void) {
  const timeout = AbortSignal.timeout(160000);
  const signal = AbortSignal.any([stop, timeout]);
  let inputTokens = 0, outputTokens = 0, trimmed = false, finished = false, limited = false;
  let content = "", approach = "", raw = "", done = false;
  try {
    const response = await fetch("/api/chat", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal,
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      requestVisitorCheck(data);
      throw new InferenceError(data?.error || "The model could not respond. Try again.", response.status);
    }
    if (!response.body || !response.headers.get("content-type")?.includes("text/event-stream"))
      throw new InferenceError("No response stream. Reconnect and try again.");
    const reader = response.body.getReader(), decoder = new TextDecoder();
    const parser = new SSEParser(event => {
      if (done) return;
      if (event.data === "[DONE]") { done = true; finished = true; return; }
      const data = JSON.parse(event.data);
      if (event.event === "error" || data.error)
        throw new InferenceError(typeof data.error === "string" ? data.error : "The model stopped responding. Please retry.");
      if (event.event === "meta") {
        inputTokens = data.inputTokens;
        trimmed = Boolean(data.trimmed);
        return;
      }
      outputTokens = data.usage?.completion_tokens ?? outputTokens;
      for (const choice of data.choices || []) {
        const delta = choice.delta || {};
        content += delta.content || "";
        approach += delta.reasoning_content || delta.reasoning || "";
        if (choice.finish_reason) finished = true;
        limited ||= choice.finish_reason === "length";
      }
      const next = (approach && body.approach ? "<think>" + approach + "</think>" : "") + content;
      if (next.length > 100000) throw new InferenceError("The response exceeded the display limit. Request a smaller answer.", 413);
      if (next !== raw) { raw = next; onText(raw); }
    });
    try {
      while (!done) {
        const chunk = await reader.read();
        if (chunk.done) break;
        parser.push(decoder.decode(chunk.value, { stream: true }));
      }
      parser.push(decoder.decode());
      parser.finish();
    } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
    signal.throwIfAborted();
    if (!finished) throw new InferenceError("Connection interrupted before completion. Retry the message.");
    if (!splitApproach(raw).answer) throw new InferenceError("No answer was generated. Try a shorter question or turn Thinking off.", 422);
    return { raw, limited, trimmed, tokens: inputTokens + outputTokens };
  } catch (error) {
    if (stop.aborted || error instanceof InferenceError) throw error;
    throw new InferenceError(timeout.aborted ? "The model timed out. Try a smaller request." : "The response was interrupted. Reconnect and retry.");
  }
}
