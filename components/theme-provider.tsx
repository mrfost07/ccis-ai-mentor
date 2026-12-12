"use client";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

type Theme = "dark" | "light";
const ThemeContext = createContext<{ theme: Theme; toggle: (button: HTMLButtonElement) => void }>({ theme: "dark", toggle: () => {} });

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = useState<Theme>("dark");
  const target = useRef<Theme>("dark");
  const active = useRef<ViewTransition | null>(null);

  function apply(next: Theme) {
    document.documentElement.classList.toggle("dark", next === "dark");
    document.documentElement.style.colorScheme = next;
    setTheme(next);
  }

  useEffect(() => {
    target.current = document.documentElement.classList.contains("dark") ? "dark" : "light";
    setTheme(target.current);
    const sync = (event: StorageEvent) => {
      if (event.key !== "ccis-theme") return;
      active.current?.skipTransition();
      target.current = event.newValue === "light" ? "light" : "dark";
      apply(target.current);
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);

  function toggle(button: HTMLButtonElement) {
    const root = document.documentElement;
    const next = target.current === "dark" ? "light" : "dark";
    target.current = next;
    active.current?.skipTransition();
    try { localStorage.setItem("ccis-theme", next); } catch { /* Keep the change in this tab. */ }

    if (!document.startViewTransition || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      apply(next);
      return;
    }

    // Measure the control itself so keyboard and edge clicks have the same origin.
    const rect = button.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const radius = Math.ceil(Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y)));
    root.style.setProperty("--reveal-x", x + "px");
    root.style.setProperty("--reveal-y", y + "px");
    root.style.setProperty("--reveal-radius", radius + "px");
    root.dataset.themeReveal = "";

    const transition = document.startViewTransition(() => {
      // A second click or a cross-tab change can precede the snapshot callback.
      flushSync(() => apply(target.current));
    });
    active.current = transition;
    void transition.finished.finally(() => {
      if (active.current !== transition) return;
      active.current = null;
      delete root.dataset.themeReveal;
      for (const key of ["--reveal-x", "--reveal-y", "--reveal-radius"]) root.style.removeProperty(key);
    });
  }

  return <ThemeContext.Provider value={{ theme, toggle }}>{children}</ThemeContext.Provider>;
}
export const useTheme = () => useContext(ThemeContext);
