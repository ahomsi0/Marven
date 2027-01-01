"use client";

import { useEffect } from "react";
import { getSystemPrompt, setSystemPrompt } from "@/lib/systemPrompt";
import { useT } from "@/lib/i18n";
import { isMacPlatform } from "@/lib/keybindings";
import { useSavedFields } from "@/hooks/useSavedFields";
import { Group } from "../primitives";
import { mainButton, quietButton, textareaClass } from "../styles";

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
    <Group title={tr("settings.general.systemPrompt")} hint={tr("settings.general.systemPromptHint")}>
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
        aria-label={tr("settings.general.systemPrompt")}
        className={textareaClass}
      />
      <div className="mt-2.5 flex items-center justify-end gap-3">
        <span className="text-caption text-[var(--m-text-faint)]">{tr("settings.general.saveShortcut", { shortcut: isMacPlatform() ? "⌘↵" : "Ctrl+Enter" })}</span>
        <button type="button" onClick={saveSystemPrompt} disabled={!systemPromptDirty} className={systemPromptDirty ? mainButton : quietButton}>
          {systemPromptDirty ? tr("settings.save") : tr("settings.saved")}
        </button>
      </div>
    </Group>
  );
}
