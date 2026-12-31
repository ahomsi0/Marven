"use client";

import { useEffect } from "react";
import { getSystemPrompt, setSystemPrompt } from "@/lib/systemPrompt";
import { useT } from "@/lib/i18n";
import { isMacPlatform } from "@/lib/keybindings";
import { useSavedFields } from "@/hooks/useSavedFields";

// Called by SettingsModal so an unsaved draft survives switching pages.
export function useSystemPromptSettings() {
  const { fields, saved, set, load, saveAll } = useSavedFields({ prompt: "" }, { save: ({ prompt = "" }) => setSystemPrompt(prompt) });
  useEffect(() => load({ prompt: getSystemPrompt() }), [load]);
  return {
    systemPromptDraft: fields.prompt,
    setSystemPromptDraft: (value: string) => set("prompt", value),
    systemPromptDirty: fields.prompt !== saved.prompt,
    saveSystemPrompt: () => void saveAll(),
  };
}

export type SystemPromptSettings = ReturnType<typeof useSystemPromptSettings>;

export function SystemPromptSection({ settings }: { settings: SystemPromptSettings }) {
  const { t: tr } = useT();
  const { systemPromptDraft, setSystemPromptDraft, systemPromptDirty, saveSystemPrompt } = settings;

  return (
    <div>
      <h3 className="mb-1 text-[13px] font-medium text-[var(--m-text)]">{tr("settings.general.systemPrompt")}</h3>
      <p className="mb-3 text-[12px] text-[var(--m-text-faint)]">
        {tr("settings.general.systemPromptHint")}
      </p>
      <textarea
        rows={4}
        value={systemPromptDraft}
        onChange={(e) => setSystemPromptDraft(e.target.value)}
        onBlur={saveSystemPrompt}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            saveSystemPrompt();
          }
        }}
        placeholder={tr("settings.general.systemPromptPlaceholder")}
        className="w-full resize-y rounded-lg border border-[var(--m-border)] bg-[var(--m-bg)] px-3 py-2 text-[12px] leading-5 text-[var(--m-text)] outline-none placeholder:text-[var(--m-text-faint)] focus:border-[var(--m-accent)]/60"
      />
      <div className="mt-2 flex items-center justify-end gap-2">
        <span className="text-[12px] text-[var(--m-text-faint)]">{tr("settings.general.saveShortcut", { shortcut: isMacPlatform() ? "⌘↵" : "Ctrl+Enter" })}</span>
        <button
          type="button"
          onClick={saveSystemPrompt}
          disabled={!systemPromptDirty}
          className={`rounded-md px-3 py-1 text-[12px] transition-colors ${
            systemPromptDirty
              ? "bg-[var(--m-accent)] text-[var(--m-bg)] hover:opacity-90"
              : "border border-[var(--m-border-subtle)] text-[var(--m-text-faint)]"
          }`}
        >
          {systemPromptDirty ? tr("settings.save") : tr("settings.saved")}
        </button>
      </div>
    </div>
  );
}
