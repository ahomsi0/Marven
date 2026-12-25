"use client";

import { useEffect, useRef, type RefObject } from "react";

/**
 * Keyboard behaviour of an open menu: its first item takes focus, the arrow
 * keys, Home and End move between items, Escape and Tab close it, and focus
 * goes back to where it was unless something else took it (a rename field).
 */
export function useMenuKeys(ref: RefObject<HTMLElement | null>, open: boolean, onClose: () => void): void {
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    const items = () => [...(ref.current?.querySelectorAll<HTMLElement>("button:not([disabled])") ?? [])];
    items()[0]?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === "Tab") {
        e.preventDefault();
        e.stopPropagation();
        close.current();
        return;
      }
      const all = items();
      const at = all.indexOf(document.activeElement as HTMLElement);
      const next = e.key === "ArrowDown" ? (at + 1) % all.length
        : e.key === "ArrowUp" ? (at <= 0 ? all.length : at) - 1
        : e.key === "Home" ? 0
        : e.key === "End" ? all.length - 1
        : null;
      if (next === null) return;
      e.preventDefault();
      e.stopPropagation();
      all[next]?.focus();
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      if (!document.activeElement || document.activeElement === document.body) before?.focus?.();
    };
  }, [ref, open]);
}
