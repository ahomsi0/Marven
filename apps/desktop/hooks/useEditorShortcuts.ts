"use client";

import { useEffect, useRef } from "react";
import { eventMatchesCombo, getBindingCombo, isMacPlatform, loadKeybindings } from "@/lib/keybindings";

/**
 * What each shortcut does in the agent workspace, by its id in
 * lib/keybindings.ts. The command palette's and Settings' own shortcuts work
 * everywhere, so the layout handles those (ChatLayout).
 */
export interface EditorShortcuts {
  "save-file": () => void;
  "close-tab": () => void;
  "toggle-sidebar": () => void;
  "toggle-terminal": () => void;
  "toggle-chat": () => void;
  "quick-open": () => void;
  "find": () => void;
  "find-replace": () => void;
  "next-match": () => void;
  "prev-match": () => void;
  "global-search": () => void;
  "inline-ai-edit": () => void;
  "git-panel": () => void;
}

/**
 * Runs the workspace's shortcuts with the keys set in Settings → Keyboard.
 * They work from text fields too: selecting code and pressing the AI edit key,
 * or searching while typing, must not need a click elsewhere first.
 */
export function useEditorShortcuts(shortcuts: EditorShortcuts): void {
  const latest = useRef(shortcuts);
  latest.current = shortcuts;

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.defaultPrevented || ["Control", "Meta", "Alt", "Shift"].includes(e.key)) return;
      const isMac = isMacPlatform();
      const overrides = loadKeybindings();
      const pressed = (id: string) => {
        const combo = getBindingCombo(id, isMac, overrides);
        return combo !== null && eventMatchesCombo(e, combo);
      };
      const ids = Object.keys(latest.current) as (keyof EditorShortcuts)[];
      const id = ids.find(pressed);
      if (!id) return;
      e.preventDefault(); // or the menu's ⌘W closes the window
      // A dialog in front owns the keyboard: ⌘W there must not close the file behind it.
      if (document.querySelector('[aria-modal="true"]')) return;
      latest.current[id]();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);
}
