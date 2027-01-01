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
import { plainButton, quietButton } from "./styles";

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
    <div>
      <p role="alert" className="mb-3 text-ui text-[var(--m-danger)] empty:hidden">{problem}</p>
      <div className="divide-y divide-[var(--m-border-subtle)]">
        {DEFAULT_KEYBINDINGS.map((kb) => {
          const current = formatBinding(kb.id, isMacPlatform(), kbOverrides);
          const isOverridden = Boolean(kbOverrides[kb.id]);
          const isCapturing = capturingId === kb.id;

          return (
            <div key={kb.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
              <span className="min-w-[160px] flex-1 text-row text-[var(--m-text)]">
                {trAny(`settings.keyboard.actions.${kb.id}`, { defaultValue: kb.label })}
              </span>

              {/* Reset button — only shown when overridden */}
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
                  className={plainButton}
                >
                  {tr("settings.keyboard.reset")}
                </button>
              )}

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
                className={`inline-flex min-h-7 min-w-[72px] items-center justify-center rounded-md border px-2 text-caption font-medium transition-colors ${
                  isCapturing
                    ? "border-[var(--m-accent)] bg-[var(--m-accent-soft)] text-[var(--m-text)] outline-none"
                    : "border-transparent bg-[var(--m-surface-2)] text-[var(--m-text)] hover:bg-[var(--m-surface-3)]"
                }`}
              >
                {isCapturing ? tr("settings.keyboard.pressKey") : current}
              </button>
            </div>
          );
        })}
      </div>

      <div className="mt-6 flex justify-end">
        <button
          type="button"
          onClick={() => {
            resetKeybindings();
            setKbOverrides({});
            setCapturingId(null);
          }}
          className={quietButton}
        >
          {tr("settings.keyboard.resetAll")}
        </button>
      </div>
    </div>
  );
}
