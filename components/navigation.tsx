"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChatCircle, Code } from "@phosphor-icons/react";
export function Navigation() {
  const path = usePathname();
  return <nav aria-label="Mentor tools" className="tool-navigation"><Link className="app-name" href="/">CCIS AI Mentor</Link><div><Link href="/" aria-current={path === "/" ? "page" : undefined}><ChatCircle size={16} />Chat</Link><Link href="/agent" aria-current={path === "/agent" ? "page" : undefined}><Code size={16} />Coding agent</Link></div></nav>;
}
