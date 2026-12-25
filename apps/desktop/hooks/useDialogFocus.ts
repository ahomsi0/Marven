"use client";

import { useEffect, useRef, type KeyboardEvent, type RefObject } from "react";

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Keyboard behaviour of a dialog that covers the window: focus moves into it,
 * Tab stays inside, Escape and ⌘/Ctrl+W close it, and focus goes back to where
 * it was. Put `ref` on the box (with tabIndex -1) and `onKeyDown` around it.
 */
export function useDialogFocus(ref: RefObject<HTMLElement | null>, onClose: () => void, active = true): (e: KeyboardEvent) => void {
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    if (!active) return;
    const before = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    return () => before?.focus?.();
  }, [ref, active]);

  return (e) => {
    const box = ref.current;
    if (!active || !box || e.defaultPrevented) return;
    if (e.key === "Escape" || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "w")) {
      e.preventDefault(); // ⌘W would close the window
      close.current();
      return;
    }
    if (e.key !== "Tab") return;
    const items = [...box.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.getClientRects().length > 0);
    const first = items[0], last = items[items.length - 1];
    const at = document.activeElement;
    if (!first) e.preventDefault();
    else if (e.shiftKey && (at === first || at === box)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); }
  };
}
