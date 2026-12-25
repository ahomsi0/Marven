"use client";

import { useState } from "react";
import { useT } from "@/lib/i18n";
import {
  DEFAULT_KEYBINDINGS,
  loadKeybindings,
  saveKeybindings,
  resetKeybindings,
  bindingUsing,
  formatBinding,
  isMacPlatform,
  isUsableCombo,
  parseCombo,
} from "@/lib/keybindings";

function formatKeyEvent(e: KeyboardEvent): string {
  const isMac = navigator.platform.toLowerCase().includes("mac");
  const parts: string[] = [];
  if (e.ctrlKey) parts.push(isMac ? "⌃" : "Ctrl+");
  if (e.altKey) parts.push(isMac ? "⌥" : "Alt+");
  if (e.shiftKey) parts.push(isMac ? "⇧" : "Shift+");
  if (e.metaKey) parts.push(isMac ? "⌘" : "Win+");
  const key =
    e.key === " " ? "Space" : e.key.length === 1 ? e.key.toUpperCase() : e.key;
  parts.push(key);
  return parts.join("");
}

export function KeyboardPage() {
  const { t: tr } = useT();
  // For keys built from runtime ids (keybindings) that the typed `tr` can't check.
  const trAny = tr as unknown as (key: string, opts?: Record<string, unknown>) => string;
  // Keyboard bindings state
  const [kbOverrides, setKbOverrides] = useState<Record<string, string>>(loadKeybindings);
  const [capturingId, setCapturingId] = useState<string | null>(null);
  // Why the last keys pressed weren't accepted.
  const [problem, setProblem] = useState("");

  return (
    <div className="space-y-3">
      <p role="alert" className="text-[12px] text-[var(--m-danger)] empty:hidden">{problem}</p>
      <div className="rounded-lg border border-[var(--m-border-subtle)] overflow-hidden">
        {DEFAULT_KEYBINDINGS.map((kb, i) => {
          const current = formatBinding(kb.id, isMacPlatform(), kbOverrides);
          const isOverridden = Boolean(kbOverrides[kb.id]);
          const isCapturing = capturingId === kb.id;

          return (
            <div
              key={kb.id}
              className={`flex items-center gap-3 px-4 py-2.5 ${
                i < DEFAULT_KEYBINDINGS.length - 1
                  ? "border-b border-[var(--m-border-subtle)]"
                  : ""
              }`}
            >
              {/* Label */}
              <span className="min-w-[160px] flex-1 text-[12px] text-[var(--m-text)]">
                {trAny(`settings.keyboard.actions.${kb.id}`, { defaultValue: kb.label })}
              </span>

              {/* Binding chip */}
              <button
                type="button"
                title={isCapturing ? tr("settings.keyboard.capturing") : tr("settings.keyboard.reassign")}
                onClick={() => {
                  setProblem("");
                  if (isCapturing) {
                    setCapturingId(null);
                    return;
                  }
                  setCapturingId(kb.id);
                }}
                onKeyDown={(e) => {
                  if (!isCapturing) return;
                  e.preventDefault();
                  e.stopPropagation();
                  if (e.key === "Escape") {
                    setCapturingId(null);
                    return;
                  }
                  // Ignore bare modifier presses
                  if (
                    ["Control", "Meta", "Alt", "Shift"].includes(e.key)
                  ) {
                    return;
                  }
                  const combo = formatKeyEvent(e.nativeEvent);
                  const parsed = parseCombo(combo, isMacPlatform());
                  if (!parsed || !isUsableCombo(parsed)) {
                    setProblem(tr("settings.keyboard.needsModifier"));
                    return;
                  }
                  const taken = bindingUsing(parsed, kb.id, isMacPlatform(), kbOverrides);
                  if (taken) {
                    setProblem(tr("settings.keyboard.taken", {
                      keys: combo,
                      action: trAny(`settings.keyboard.actions.${taken.id}`, { defaultValue: taken.label }),
                    }));
                    return;
                  }
                  setProblem("");
                  const next = { ...kbOverrides, [kb.id]: combo };
                  setKbOverrides(next);
                  saveKeybindings(next);
                  setCapturingId(null);
                }}
                className={`inline-flex min-w-[64px] items-center justify-center rounded border px-1.5 py-0.5 font-mono text-[12px] transition-all ${
                  isCapturing
                    ? "animate-pulse border-[var(--m-accent)]/60 bg-[var(--m-accent)]/10 text-[var(--m-accent)] outline-none"
                    : "border-[var(--m-border)] bg-[var(--m-surface-2)] text-[var(--m-text)] hover:border-[var(--m-accent)]/40 hover:bg-[var(--m-accent)]/5"
                }`}
              >
                {isCapturing ? tr("settings.keyboard.pressKey") : current}
              </button>

              {/* Reset button — only shown when overridden */}
              <div className="w-[48px] flex items-center justify-end">
                {isOverridden && (
                  <button
                    type="button"
                    title={tr("settings.keyboard.resetDefault")}
                    onClick={() => {
                      const next = { ...kbOverrides };
                      delete next[kb.id];
                      setKbOverrides(next);
                      saveKeybindings(next);
                      if (capturingId === kb.id) setCapturingId(null);
                    }}
                    className="rounded px-1.5 py-0.5 text-[12px] text-[var(--m-text-faint)] transition-colors hover:text-[var(--m-accent)]"
                  >
                    {tr("settings.keyboard.reset")}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <button
        type="button"
        onClick={() => {
          resetKeybindings();
          setKbOverrides({});
          setCapturingId(null);
        }}
        className="w-full rounded-lg border border-[var(--m-border)] py-2 text-[12px] text-[var(--m-text-faint)] transition-colors hover:border-[var(--m-text-faint)] hover:text-[var(--m-text-muted)]"
      >
        {tr("settings.keyboard.resetAll")}
      </button>
    </div>
  );
}
