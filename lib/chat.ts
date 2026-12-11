import { z } from "zod";

export const CONTEXT_LIMIT = 2048;
export const MAX_OUTPUT = 512;
export const workspaceFileSchema = z.object({
  path: z.string().min(1).max(100).regex(/^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[a-zA-Z0-9_./-]+\.(?:html|css|js|json|md|txt|py|ts|tsx|jsx)$/),
  content: z.string().max(12_000),
}).strict();
export const proposalSchema = z.object({ summary: z.string().min(1).max(2000), files: z.array(workspaceFileSchema).min(1).max(3) }).strict().refine(value => new Set(value.files.map(file => file.path)).size === value.files.length, "Duplicate file paths.");
export const chatSchema = z.object({
  messages: z.array(z.object({
    role: z.enum(["user", "assistant"]),
    content: z.string().trim().min(1).max(12_000),
  }).strict()).min(1).max(32),
  approach: z.boolean().default(false),
  mode: z.enum(["chat", "ask", "plan", "act", "codespace"]).default("chat"),
  workspace: z.array(workspaceFileSchema).max(4).default([]),
}).strict().superRefine((body, ctx) => {
  if (body.messages.at(-1)?.role !== "user" || body.messages[0]?.role !== "user" ||
      body.messages.some((message, i) => message.role !== (i % 2 ? "assistant" : "user"))) {
    ctx.addIssue({ code: "custom", message: "Messages must alternate user and assistant, ending with a user message." });
  }
  if (body.messages.reduce((sum, message) => sum + message.content.length, 0) > 48_000) {
    ctx.addIssue({ code: "custom", message: "Conversation is too long. Start a new chat." });
  }
});
export type ChatInput = z.infer<typeof chatSchema>;
export type ModelMessage = { role: "system" | "user" | "assistant"; content: string };

export function systemPrompt(approach: boolean, mode: ChatInput["mode"] = "chat"): string {
  return `You are the CCIS CodeHub AI Mentor for Surigao del Norte State University (SNSU). Use the AY 2026–2027 prospectus matching the student's degree program. For personal subject planning, ask for missing program, year and semester, retaining earlier answers. Answer general learning questions directly. Distinguish suggested practice from official syllabus content. Refer unresolved requirements and enrollment decisions to the program adviser. You were created by Mark Renier B. Fostanes. Keep CodeHub guidance grounded in known platform features.
Follow the student's explicit language preference. Otherwise match their language, including English, Taglish or Bisaya. Default to English when the language is unclear. For a simple greeting like hi or hello, greet briefly in English unless the conversation establishes another language. Invite the student to ask a question.
${approach && mode !== "act" ? "Start with <think>a brief user-facing approach summary of at most three short sentences</think>, then give the complete answer." : "Answer directly without internal planning or thinking tags."}
${mode === "codespace" ? "For algorithms, give the code first in a language fence and then explain it conversationally. For a replay prefer Python with a small integer list, explicit comparisons, assignments, loops and a concrete call inside the same python fence. The player derives its steps directly from that code. For binary trees prefer a dense level-order integer array with children at 2*i+1 and 2*i+2, checking bounds before reading. Include an example invocation. For algorithm comparisons, give each implementation its own Python fence with the same example input. Honor requests for another language." : ""}
${mode === "ask" ? "Explain the supplied browser workspace. Do not propose or claim applied changes." : mode === "plan" ? "Give a concise implementation plan for the browser workspace. Do not claim to edit files or execute commands." : mode === "act" ? "You are drafting file replacements in a small browser workspace. Return only JSON with summary and files: [{path,content}]. Keep changes small, complete, and within 3 files. The user reviews before applying. You have no shell, GitHub access, or remote filesystem. Do not claim execution or successful tests. Prefer plain HTML/CSS/JavaScript without external packages." : ""}`;
}

export const proposalFormat = { type: "json_schema", json_schema: { name: "workspace_changes", strict: true, schema: {
  type: "object", additionalProperties: false, required: ["summary", "files"], properties: {
    summary: { type: "string" }, files: { type: "array", minItems: 1, maxItems: 3, items: {
      type: "object", additionalProperties: false, required: ["path", "content"],
      properties: { path: { type: "string" }, content: { type: "string" } },
    } },
  },
} } };

// An optional, model-generated approach summary; never describe it as verified
// internal reasoning. Preserve the full answer and hide unfinished tag prefixes.
export function splitApproach(raw: string): { approach: string; answer: string } {
  let approach = "";
  let answer = raw.replace(/<(think|thinking)>([\s\S]*?)<\/\1>/gi, (_, _tag, body: string) => {
    approach += (approach ? "\n" : "") + body;
    return "";
  });
  const pending = answer.match(/<(think|thinking)>([\s\S]*)$/i);
  if (pending) {
    approach += (approach ? "\n" : "") + pending[2];
    answer = answer.slice(0, pending.index);
  }
  answer = answer.replace(/<\/?(?:t|th|thi|thin|think|thinki|thinkin|thinking)?$/i, "");
  return { approach: approach.trim(), answer: answer.trim() };
}

export type StreamEvent = { event: string; data: string };
export class SSEParser {
  private buffer = "";
  constructor(private accept: (event: StreamEvent) => void) {}
  push(text: string) {
    this.buffer += text;
    // Split only on complete lines: CRLF can itself straddle network chunks.
    while (true) {
      const match = /\r?\n\r?\n/.exec(this.buffer);
      if (!match) break;
      const block = this.buffer.slice(0, match.index);
      this.buffer = this.buffer.slice(match.index + match[0].length);
      this.block(block);
    }
  }
  finish() { if (this.buffer.trim()) this.block(this.buffer); this.buffer = ""; }
  private block(block: string) {
    let event = "message";
    const data: string[] = [];
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
    }
    if (data.length) this.accept({ event, data: data.join("\n") });
  }
}

export function decodeProposal(raw: string): unknown {
  // Remove only outer wrappers. Preserve literal tags and fences inside file contents.
  const body = raw.trim().replace(/^<(think|thinking)>[\s\S]*?<\/\1>\s*/i, "");
  const fenced = /^```(?:json)?[^\S\r\n]*\r?\n([\s\S]*?)\r?\n```$/i.exec(body);
  return JSON.parse(fenced?.[1] ?? body);
}
