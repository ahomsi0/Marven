"use client";

import { useEffect, useState } from "react";
import { MoonIcon, SunIcon } from "./Icons";

type Theme = "light" | "dark";
export const THEME_KEY = "marven-theme";

/** Runs in <head> before paint so the page never flashes the wrong theme. */
export const themeBootScript = `(function(){try{var t=localStorage.getItem('${THEME_KEY}');if(t!=='light'&&t!=='dark'){t=matchMedia('(prefers-color-scheme: light)').matches?'light':'dark'}document.documentElement.dataset.theme=t}catch(e){}})();`;

function current(): Theme {
  return document.documentElement.dataset.theme === "light" ? "light" : "dark";
}

const CHANGED = "marven-theme-change";

function apply(next: Theme) {
  document.documentElement.dataset.theme = next;
  dispatchEvent(new Event(CHANGED));
}

export function toggleTheme() {
  const next: Theme = current() === "dark" ? "light" : "dark";
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch {}
  apply(next);
}

/** The theme on screen, whoever changed it; null until the page has loaded. */
export function useTheme(): Theme | null {
  const [theme, setTheme] = useState<Theme | null>(null);
  useEffect(() => {
    const read = () => setTheme(current());
    read();
    addEventListener(CHANGED, read);
    return () => removeEventListener(CHANGED, read);
  }, []);
  return theme;
}

export function ThemeToggle({ className = "" }: { className?: string }) {
  const theme = useTheme();

  useEffect(() => {
    // Follow the system while the visitor hasn't picked a theme themselves.
    const mq = matchMedia("(prefers-color-scheme: light)");
    const onChange = () => {
      let saved: string | null = null;
      try {
        saved = localStorage.getItem(THEME_KEY);
      } catch {}
      if (!saved) apply(mq.matches ? "light" : "dark");
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const label = theme === "light" ? "Switch to dark theme" : "Switch to light theme";
  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={label}
      title={label}
      className={`grid size-9 place-items-center rounded-lg text-mute transition hover:bg-panel-2 hover:text-ink ${className}`}
    >
      {theme === "light" ? <MoonIcon /> : <SunIcon />}
    </button>
  );
}
