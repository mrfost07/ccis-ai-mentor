"use client";
import { Check, Copy } from "@phosphor-icons/react";
import { useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { splitApproach } from "@/lib/chat";

function CodeBlock({ children }: { children: React.ReactNode }) {
  const [copied, setCopied] = useState(false);
  return <div className="code-block"><button type="button" aria-label="Copy code" onClick={async event => {
    const text = event.currentTarget.parentElement?.querySelector("pre")?.textContent || "";
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1600); } catch { setCopied(false); }
  }}>{copied ? <Check size={15} /> : <Copy size={15} />}{copied ? "Copied" : "Copy"}</button><pre>{children}</pre></div>;
}
function Markdown({ text }: { text: string }) {
  return <ReactMarkdown remarkPlugins={[remarkGfm]} components={{
    pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
    a: ({ children, href }) => <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>,
    img: ({ alt }) => <span>[Image: {alt || "not loaded"}]</span>,
  }}>{text}</ReactMarkdown>;
}
export function Answer({ raw, streaming }: { raw: string; streaming?: boolean }) {
  const { approach, answer } = splitApproach(raw);
  return <div className="mentor-markdown">
    {approach && <details className="approach"><summary>Thinking{streaming && !answer ? " · generating" : ""}</summary><div><Markdown text={approach} /><small>Generated approach summary; it may contain mistakes.</small></div></details>}
    {answer ? <Markdown text={answer} /> : streaming && !approach ? <span className="waiting-text">Waiting for the model<span aria-hidden="true">…</span></span> : null}
  </div>;
}
