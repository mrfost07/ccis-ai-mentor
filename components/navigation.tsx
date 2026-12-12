"use client";
import Link from "next/link";
import { ChatCircle, Code, Moon, Sun } from "@phosphor-icons/react";
import { IconButton } from "./ui/action-button";
import { Tooltip } from "./ui/tooltip-hint";
import { useTheme } from "./theme-provider";

export function SidebarNavigation({ codespace = false }: { codespace?: boolean }) {
  return <nav className="sidebar-navigation" aria-label="Mentor tools">
    <Link className="sidebar-brand" href="/"><span className="brand-symbol"><img src="/codehub-mark.png" width="25" height="21" alt="CodeHub" /></span><span>AI Mentor<span className="brand-description">Your programming companion</span></span></Link>
    <div className="sidebar-tools"><Link href="/" aria-current={codespace ? undefined : "page"}><ChatCircle size={17} />Chat</Link><Link href="/codespace" aria-current={codespace ? "page" : undefined}>Codespace</Link><Link href="/agent"><Code size={17} />Coding agent</Link></div>
  </nav>;
}

export function ScreenActions({ workspace = false, codespace = false, unsaved = false }: { workspace?: boolean; codespace?: boolean; unsaved?: boolean }) {
  const leave = (event: { preventDefault: () => void }) => {
    if (unsaved && !window.confirm("Leave the agent and lose unsaved edits or proposals?")) event.preventDefault();
  };
  const { theme, toggle } = useTheme();
  const label = theme === "dark" ? "Switch to light mode" : "Switch to dark mode";
  return <div className="screen-actions"><Link onNavigate={leave} className="codespace-link" href={codespace ? "/" : "/codespace"}>{codespace ? "Chat" : "Codespace"}</Link>
    <Tooltip content={workspace ? "Back to chat" : "Coding agent"} side="bottom" align="end"><Link onNavigate={leave} href={workspace ? "/" : "/agent"} aria-label={workspace ? "Chat" : "Coding agent"} className={`route-shortcut ${workspace ? "" : "mobile-shortcut"}`}>{workspace ? <ChatCircle size={18} /> : <Code size={18} />}</Link></Tooltip>
    <Tooltip content={label} side="bottom" align="end"><IconButton icon={theme === "dark" ? Sun : Moon} label={label} onClick={event => toggle(event.currentTarget)} /></Tooltip>
  </div>;
}
