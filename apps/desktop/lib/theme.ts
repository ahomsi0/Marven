"use client";

import { useEffect, useState } from "react";

export type Theme = "dark" | "light" | "midnight" | "aurora";
/** What the user picked: a theme, or light/dark following the system. */
export type ThemeChoice = Theme | "system";

const KEY = "marven-theme";

export const THEME_CHANGE_EVENT = "marven:theme-change";

const LIGHT_QUERY = "(prefers-color-scheme: light)";
const DARK_THEMES: Theme[] = ["dark", "midnight", "aurora"];

/** Returns true if the theme renders dark UI (terminal stays dark). */
export function isDarkTheme(t: Theme): boolean {
  return DARK_THEMES.includes(t);
}

export function getThemeChoice(): ThemeChoice {
  if (typeof window === "undefined") return "dark";
  const v = localStorage.getItem(KEY);
  return v === "light" || v === "midnight" || v === "aurora" || v === "system" ? v : "dark";
}

/** The theme to show for a choice. */
function resolve(choice: ThemeChoice): Theme {
  if (choice !== "system") return choice;
  return window.matchMedia?.(LIGHT_QUERY).matches ? "light" : "dark";
}

/** The theme showing now. */
export function getStoredTheme(): Theme {
  return typeof window === "undefined" ? "dark" : resolve(getThemeChoice());
}

/** Shows the current theme in this window, and tells everything that draws by theme. */
function apply(): void {
  const theme = getStoredTheme();
  document.documentElement.setAttribute("data-theme", theme);
  window.dispatchEvent(new CustomEvent<Theme>(THEME_CHANGE_EVENT, { detail: theme }));
}

export function setStoredTheme(choice: ThemeChoice): void {
  if (typeof window === "undefined") return;
  localStorage.setItem(KEY, choice);
  apply();
}

export function useTheme(): { theme: Theme; choice: ThemeChoice; setTheme: (t: ThemeChoice) => void } {
  const [state, setState] = useState<{ theme: Theme; choice: ThemeChoice }>({ theme: "dark", choice: "dark" });
  useEffect(() => {
    const read = () => {
      const next = { theme: getStoredTheme(), choice: getThemeChoice() };
      setState((prev) => (prev.theme === next.theme && prev.choice === next.choice ? prev : next));
    };
    read();
    document.documentElement.setAttribute("data-theme", getStoredTheme());

    // Another window changed the theme: restyle this window too, not just this hook's consumers.
    const onStorage = (e: StorageEvent) => {
      if (e.key === KEY || e.key === null) apply();
    };
    const system = window.matchMedia?.(LIGHT_QUERY);
    const onSystem = () => {
      if (getThemeChoice() === "system") apply();
    };
    window.addEventListener(THEME_CHANGE_EVENT, read);
    window.addEventListener("storage", onStorage);
    system?.addEventListener("change", onSystem);
    return () => {
      window.removeEventListener(THEME_CHANGE_EVENT, read);
      window.removeEventListener("storage", onStorage);
      system?.removeEventListener("change", onSystem);
    };
  }, []);
  return { ...state, setTheme: setStoredTheme };
}
