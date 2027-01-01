"use client";

import { useState } from "react";
import { readStats as readInlineStats, resetStats as resetInlineStats } from "@/lib/completion/telemetry";
import { useT } from "@/lib/i18n";
import { Dropdown } from "../../Dropdown";
import { Row, Switch } from "../primitives";
import { fieldHint, inputClass, labelClass, quietButton } from "../styles";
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

  async function saveDelay() {
    await saveBackendSettings({ inlineCompletionDebounceMs });
    window.dispatchEvent(new CustomEvent("marven:settings-changed"));
  }

  return (
    <div data-testid="setting-inline-completions">
      <Row label={tr("settings.general.inlineCompletions")} hint={tr("settings.general.inlineCompletionsHint")}>
        <Switch
          label={tr("settings.general.inlineCompletions")}
          checked={inlineCompletionsEnabled}
          onChange={async (next) => {
            setInlineCompletionsEnabled(next);
            await saveBackendSettings({ inlineCompletionsEnabled: next });
            window.dispatchEvent(new CustomEvent("marven:settings-changed"));
          }}
        />
      </Row>

      {inlineCompletionsEnabled && (
        <div className="mt-4 space-y-4">
          <div>
            <label
              id="inline-completion-provider-label"
              htmlFor="inline-completion-provider"
              className={labelClass}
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
              className="w-full"
            />
          </div>

          <div>
            <label htmlFor="inline-completion-model" className={labelClass}>
              {tr("settings.general.model")}
            </label>
            <input
              id="inline-completion-model"
              type="text"
              placeholder={tr("settings.general.modelPlaceholder")}
              className={inputClass}
              value={inlineCompletionModel}
              onChange={(e) => setInlineCompletionModel(e.target.value)}
              onBlur={async () => {
                await saveBackendSettings({ inlineCompletionModel });
                window.dispatchEvent(new CustomEvent("marven:settings-changed"));
              }}
            />
            <p className={fieldHint}>
              {tr("settings.general.modelTip")}
            </p>
          </div>

          <div>
            <label htmlFor="inline-completion-delay" className={labelClass}>
              {tr("settings.general.triggerDelay", { ms: inlineCompletionDebounceMs })}
            </label>
            <input
              id="inline-completion-delay"
              type="range"
              min={100}
              max={1500}
              step={50}
              value={inlineCompletionDebounceMs}
              onChange={(e) => setInlineCompletionDebounceMs(Number(e.target.value))}
              onMouseUp={saveDelay}
              onTouchEnd={saveDelay}
              onKeyUp={saveDelay}
              className="w-full accent-[var(--m-accent)]"
            />
          </div>

          {(() => {
            void inlineStatsTick;
            const s = readInlineStats();
            return (
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                <p className="min-w-0 text-caption text-[var(--m-text-muted)]">
                  {tr("settings.general.inlineStats", { accepts: s.accepts, dismisses: s.dismisses, rate: Math.round(s.rate * 100) })}
                </p>
                <button
                  type="button"
                  className={quietButton}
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
      )}
    </div>
  );
}
