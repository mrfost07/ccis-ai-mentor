"use client";
import Link from "next/link";
import { ChatCircle, Code, Moon, Sun } from "@phosphor-icons/react";
import { IconButton } from "./ui/action-button";
import { Tooltip } from "./ui/tooltip-hint";
import { useTheme } from "./theme-provider";

export function SidebarNavigation() {
  return <nav className="sidebar-navigation" aria-label="Mentor tools">
    <Link className="sidebar-brand" href="/"><span className="brand-symbol"><img src="/codehub-mark.png" width="25" height="21" alt="CodeHub" /></span><span>AI Mentor<span className="brand-description">Your programming companion</span></span></Link>
    <div className="sidebar-tools"><Link href="/" aria-current="page"><ChatCircle size={17} />Chat</Link><Link href="/agent"><Code size={17} />Coding agent</Link></div>
  </nav>;
}

export function ScreenActions({ workspace = false }: { workspace?: boolean }) {
  const { theme, toggle } = useTheme();
  const label = theme === "dark" ? "Switch to light mode" : "Switch to dark mode";
  return <div className="screen-actions">
    <Tooltip content={workspace ? "Back to chat" : "Coding agent"} side="bottom" align="end"><Link href={workspace ? "/" : "/agent"} aria-label={workspace ? "Chat" : "Coding agent"} className={`route-shortcut ${workspace ? "" : "mobile-shortcut"}`}>{workspace ? <ChatCircle size={18} /> : <Code size={18} />}</Link></Tooltip>
    <Tooltip content={label} side="bottom" align="end"><IconButton icon={theme === "dark" ? Sun : Moon} label={label} onClick={toggle} /></Tooltip>
  </div>;
}
