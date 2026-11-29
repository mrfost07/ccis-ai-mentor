"use client";
import Script from "next/script";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowClockwise, ShieldCheck } from "@phosphor-icons/react";

type GateState = "checking" | "required" | "verifying" | "verified" | "error";
type TurnstileApi = {
  render: (element: HTMLElement, options: Record<string, unknown>) => string;
  remove: (id: string) => void;
};
declare global { interface Window { turnstile?: TurnstileApi } }

export function VisitorGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<GateState>("checking");
  const [opened, setOpened] = useState(false);
  const [siteKey, setSiteKey] = useState("");
  const [message, setMessage] = useState("");
  const [scriptReady, setScriptReady] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const container = useRef<HTMLDivElement>(null);
  const submitting = useRef(false);
  const expiry = useRef<number | null>(null);
  const verified = state === "verified";
  const needsWidget = state === "required" || state === "verifying";

  const check = useCallback(async (signal?: AbortSignal, expectVerified = false) => {
    try {
      const response = await fetch("/api/verification", { cache: "no-store", signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(10_000)]) : AbortSignal.timeout(10_000) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "The visitor check is unavailable. Please try again.");
      if (data.state === "verified") {
        expiry.current = data.expiresAt || null;
        setOpened(true); setState("verified"); setMessage("");
      } else if (data.state === "required" && typeof data.siteKey === "string" && data.siteKey) {
        if (expectVerified) throw new Error("Your browser could not keep the verification cookie. Allow cookies for this website, then try again.");
        setSiteKey(data.siteKey); setState("required"); setMessage("");
      } else throw new Error("The visitor check could not be loaded. Please try again.");
    } catch (error) {
      if (signal?.aborted) return;
      setState("error"); setMessage(error instanceof Error ? error.message : "The visitor check could not be loaded. Please try again.");
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void check(controller.signal);
    const recheck = () => { void check(); };
    const onVisible = () => { if (document.visibilityState === "visible" && expiry.current && Date.now() >= expiry.current) recheck(); };
    window.addEventListener("ccis:verification-required", recheck);
    document.addEventListener("visibilitychange", onVisible);
    return () => { controller.abort(); window.removeEventListener("ccis:verification-required", recheck); document.removeEventListener("visibilitychange", onVisible); };
  }, [check]);

  useEffect(() => {
    if (!needsWidget || scriptReady || !siteKey) return;
    const timer = setTimeout(() => {
      setState("error"); setMessage("Cloudflare could not load. Check your connection or allow challenges.cloudflare.com, then try again.");
    }, 20_000);
    return () => clearTimeout(timer);
  }, [needsWidget, scriptReady, siteKey]);

  useEffect(() => {
    if (!needsWidget || !siteKey || !scriptReady || !container.current || !window.turnstile) return;
    const api = window.turnstile;
    let active = true;
    const controller = new AbortController();
    const fail = (text: string) => { if (active) { setState("error"); setMessage(text); } };
    let id: string;
    try {
      id = api.render(container.current, {
        sitekey: siteKey, action: "visitor-entry", theme: document.documentElement.classList.contains("dark") ? "dark" : "light",
        size: "flexible", "response-field": false,
        callback: async (token: string) => {
          if (!active || submitting.current) return;
          submitting.current = true; setState("verifying");
          try {
            const response = await fetch("/api/verification", { method: "POST", headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ token }), signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]) });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || "The visitor check failed. Please try again.");
            // Confirm the browser accepted the HttpOnly cookie before showing the app.
            if (active) await check(controller.signal, true);
          } catch (error) {
            if (!controller.signal.aborted) fail(error instanceof Error ? error.message : "The visitor check failed. Please try again.");
          } finally { submitting.current = false; }
        },
        "error-callback": () => { fail("The visitor check could not finish. Please try again."); return true; },
        "expired-callback": () => fail("The visitor check expired. Please try again."),
        "timeout-callback": () => fail("The visitor check timed out. Please try again."),
      });
    } catch { fail("The visitor check could not start. Please try again."); }
    return () => { active = false; controller.abort(); if (id) api.remove(id); };
  }, [needsWidget, siteKey, scriptReady, attempt, check]);

  const retry = () => {
    setMessage("");
    if (siteKey && !scriptReady) { window.location.reload(); return; }
    setAttempt(value => value + 1); setState("checking"); void check();
  };
  return <>
    {opened && <div inert={!verified} aria-hidden={!verified || undefined}>{children}</div>}
    {!verified && <div className="visitor-screen" role={opened ? "dialog" : undefined} aria-modal={opened ? true : undefined} aria-labelledby="visitor-heading">
      <main className="visitor-content">
        <div className="visitor-brand"><span className="brand-symbol"><img src="/codehub-mark.png" width="26" height="22" alt="" /></span><span>AI Mentor</span></div>
        <h1 id="visitor-heading">A quick check before you begin</h1>
        <p>This helps keep AI Mentor available for people learning and building.</p>
        <div className="visitor-challenge">
          {needsWidget && <div ref={container} className="visitor-widget" />}
          {(state === "checking" || state === "verifying" || (needsWidget && !scriptReady)) && <p className="visitor-progress" role="status">{state === "verifying" ? "Finishing your visitor check…" : "Loading your visitor check…"}</p>}
          {state === "error" && <><p className="visitor-error" role="alert">{message}</p><button type="button" className="visitor-retry" onClick={retry}><ArrowClockwise size={16} />Try again</button></>}
        </div>
        <p className="visitor-note"><ShieldCheck size={16} aria-hidden="true" />Once verified, you can continue for eight hours.</p>
        <p className="visitor-privacy">Verification by Cloudflare. <a href="https://www.cloudflare.com/privacypolicy/" target="_blank" rel="noopener noreferrer">Privacy</a></p>
        <noscript>Enable JavaScript to complete the visitor check and use AI Mentor.</noscript>
      </main>
    </div>}
    {siteKey && <Script src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit" strategy="afterInteractive" onReady={() => setScriptReady(true)}
      onError={() => { setState("error"); setMessage("Cloudflare could not load. Check your connection or allow challenges.cloudflare.com, then try again."); }} />}
  </>;
}
