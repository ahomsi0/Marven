"use client";

import { useEffect, useState } from "react";
import { KEYBINDINGS_EVENT, formatBinding, isMacPlatform, loadKeybindings } from "@/lib/keybindings";

/** The keys currently set for a shortcut ("⌘S"), by binding id. Follows changes made in Settings → Keyboard. */
export function useBindingLabels(): (id: string) => string {
  const [overrides, setOverrides] = useState<Record<string, string> | null>(null); // null until mounted
  useEffect(() => {
    const read = () => setOverrides(loadKeybindings());
    read();
    window.addEventListener(KEYBINDINGS_EVENT, read);
    return () => window.removeEventListener(KEYBINDINGS_EVENT, read);
  }, []);
  return (id) => (overrides ? formatBinding(id, isMacPlatform(), overrides) : "");
}
