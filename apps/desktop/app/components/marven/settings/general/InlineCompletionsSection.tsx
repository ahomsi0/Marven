"use client";

import { useState } from "react";
import { readStats as readInlineStats, resetStats as resetInlineStats } from "@/lib/completion/telemetry";
import { useT } from "@/lib/i18n";
import { Dropdown } from "../../Dropdown";
import type { StoredSettings } from "../types";

// Called by SettingsModal, which fills it from the stored settings (see
// applySettings) and keeps it while other pages are shown.
export function useInlineCompletionSettings(saveBackendSettings: (patch: Record<string, unknown>) => Promise<void>) {
  const [inlineCompletionsEnabled, setInlineCompletionsEnabled] = useState<boolean>(false);
  const [inlineCompletionProvider, setInlineCompletionProvider] = useState<string>("ollama");
  const [inlineCompletionModel, setInlineCompletionModel] = useState<string>("");
  const [inlineCompletionDebounceMs, setInlineCompletionDebounceMs] = useState<number>(350);
  const [inlineStatsTick, setInlineStatsTick] = useState(0);

  function applySettings(s: StoredSettings) {
    if (typeof s.inlineCompletionsEnabled === "boolean") {
      setInlineCompletionsEnabled(s.inlineCompletionsEnabled);
    }
    if (typeof s.inlineCompletionProvider === "string" && s.inlineCompletionProvider) {
      setInlineCompletionProvider(s.inlineCompletionProvider);
    }
    if (typeof s.inlineCompletionModel === "string") {
      setInlineCompletionModel(s.inlineCompletionModel);
    }
    if (typeof s.inlineCompletionDebounceMs === "number") {
      setInlineCompletionDebounceMs(s.inlineCompletionDebounceMs);
    }
  }

  return {
    applySettings,
    saveBackendSettings,
    inlineCompletionsEnabled,
    setInlineCompletionsEnabled,
    inlineCompletionProvider,
    setInlineCompletionProvider,
    inlineCompletionModel,
    setInlineCompletionModel,
    inlineCompletionDebounceMs,
    setInlineCompletionDebounceMs,
    inlineStatsTick,
    setInlineStatsTick,
  };
}

export type InlineCompletionSettings = ReturnType<typeof useInlineCompletionSettings>;

export function InlineCompletionsSection({ settings }: { settings: InlineCompletionSettings }) {
  const { t: tr } = useT();
  const {
    saveBackendSettings,
    inlineCompletionsEnabled,
    setInlineCompletionsEnabled,
    inlineCompletionProvider,
    setInlineCompletionProvider,
    inlineCompletionModel,
    setInlineCompletionModel,
    inlineCompletionDebounceMs,
    setInlineCompletionDebounceMs,
    inlineStatsTick,
    setInlineStatsTick,
  } = settings;

  return (
    <div
      className="rounded-lg border border-[var(--m-border-subtle)] bg-[var(--m-surface)] p-4"
      data-testid="setting-inline-completions"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h3 className="text-[13px] font-medium text-[var(--m-text)]">
            {tr("settings.general.inlineCompletions")}
          </h3>
          <p className="mt-0.5 text-[12px] text-[var(--m-text-faint)]">
            {tr("settings.general.inlineCompletionsHint")}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-label={tr("settings.general.inlineCompletions")}
          aria-checked={inlineCompletionsEnabled}
          onClick={async () => {
            const next = !inlineCompletionsEnabled;
            setInlineCompletionsEnabled(next);
            await saveBackendSettings({ inlineCompletionsEnabled: next });
            window.dispatchEvent(new CustomEvent("marven:settings-changed"));
          }}
          className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
            inlineCompletionsEnabled ? "bg-[var(--m-accent)]" : "bg-[var(--m-border)]"
          }`}
        >
          <span
            className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
              inlineCompletionsEnabled ? "translate-x-5 rtl:-translate-x-5" : "translate-x-1 rtl:-translate-x-1"
            }`}
          />
        </button>
      </div>

      {inlineCompletionsEnabled && (
        <div className="mt-3 grid grid-cols-1 gap-3">
          <div>
            <label
              id="inline-completion-provider-label"
              htmlFor="inline-completion-provider"
              className="block text-[12px] text-[var(--m-text-faint)]"
            >
              {tr("settings.general.provider")}
            </label>
            <Dropdown
              id="inline-completion-provider"
              aria-labelledby="inline-completion-provider-label"
              value={inlineCompletionProvider}
              onChange={async (next) => {
                setInlineCompletionProvider(next);
                await saveBackendSettings({ inlineCompletionProvider: next });
                window.dispatchEvent(new CustomEvent("marven:settings-changed"));
              }}
              options={[
                { value: "ollama", label: tr("settings.general.localSuffix", { name: "Ollama" }) },
                { value: "lmstudio", label: tr("settings.general.localSuffix", { name: "LM Studio" }) },
                { value: "llamaserver", label: tr("settings.general.localSuffix", { name: "llama-server" }) },
                { value: "openai", label: "OpenAI" },
                { value: "anthropic", label: "Anthropic" },
                { value: "groq", label: "Groq" },
                { value: "openrouter", label: "OpenRouter" },
                { value: "nim", label: "NVIDIA NIM" },
              ]}
              className="mt-1 w-full"
            />
          </div>

          <div>
            <label className="block text-[12px] text-[var(--m-text-faint)]">
              {tr("settings.general.model")}
            </label>
            <input
              type="text"
              placeholder={tr("settings.general.modelPlaceholder")}
              className="mt-1 w-full rounded border border-[var(--m-border-subtle)] bg-[var(--m-surface-raised)] px-2 py-1 text-[12px] text-[var(--m-text)]"
              value={inlineCompletionModel}
              onChange={(e) => setInlineCompletionModel(e.target.value)}
              onBlur={async () => {
                await saveBackendSettings({ inlineCompletionModel });
                window.dispatchEvent(new CustomEvent("marven:settings-changed"));
              }}
            />
            <p className="mt-1 text-[12px] text-[var(--m-text-faint)]">
              {tr("settings.general.modelTip")}
            </p>
          </div>

          <div>
            <label className="block text-[12px] text-[var(--m-text-faint)]">
              {tr("settings.general.triggerDelay", { ms: inlineCompletionDebounceMs })}
            </label>
            <input
              type="range"
              min={100}
              max={1500}
              step={50}
              value={inlineCompletionDebounceMs}
              onChange={(e) => setInlineCompletionDebounceMs(Number(e.target.value))}
              onMouseUp={async () => {
                await saveBackendSettings({ inlineCompletionDebounceMs });
                window.dispatchEvent(new CustomEvent("marven:settings-changed"));
              }}
              onTouchEnd={async () => {
                await saveBackendSettings({ inlineCompletionDebounceMs });
                window.dispatchEvent(new CustomEvent("marven:settings-changed"));
              }}
              className="mt-1 w-full"
            />
          </div>

          <div className="rounded border border-[var(--m-border-subtle)] bg-[var(--m-surface-raised)] p-2">
            {(() => {
              void inlineStatsTick;
              const s = readInlineStats();
              return (
                <div className="flex items-center justify-between gap-2">
                  <div className="text-[12px] text-[var(--m-text-faint)]">
                    {tr("settings.general.inlineStats", { accepts: s.accepts, dismisses: s.dismisses, rate: Math.round(s.rate * 100) })}
                  </div>
                  <button
                    type="button"
                    className="rounded border border-[var(--m-border-subtle)] px-2 py-1 text-[12px] text-[var(--m-text)] hover:bg-[var(--m-surface)]"
                    onClick={() => {
                      resetInlineStats();
                      setInlineStatsTick((t) => t + 1);
                    }}
                  >
                    {tr("settings.general.resetStats")}
                  </button>
                </div>
              );
            })()}
          </div>
        </div>
      )}
    </div>
  );
}
