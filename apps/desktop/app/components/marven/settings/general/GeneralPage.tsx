"use client";

import { useMemo, type Dispatch, type SetStateAction } from "react";
import packageJson from "@/package.json";
import { useTheme } from "@/lib/theme";
import { useT } from "@/lib/i18n";
import { getBrowserBridge } from "@/lib/inAppBrowser";
import { MarvenLogo } from "../../MarvenLogo";
import { BackupSection } from "../../BackupSection";
import type { SettingsElectron, StoredSettings, VoiceDiagnostics } from "../types";
import { SystemPromptSection, useSystemPromptSettings } from "./SystemPromptSection";
import { BrowsingDataSection, useBrowsingDataSettings } from "./BrowsingDataSection";
import { AppearanceSection } from "./AppearanceSection";
import { VoiceSection, useVoiceSettings } from "./VoiceSection";
import { EditorSection, useEditorSettings } from "./EditorSection";
import { AgentSection, useAgentSettings } from "./AgentSection";
import { IndexingSection, useIndexingSettings } from "./IndexingSection";
import { InlineCompletionsSection, useInlineCompletionSettings } from "./InlineCompletionsSection";

interface UseGeneralSettingsOptions {
  electron: SettingsElectron | null;
  workspaceRoot: string | null;
  saveBackendSettings: (patch: Record<string, unknown>) => Promise<void>;
  elevenLabsKey: string;
  setKeysSaved: Dispatch<SetStateAction<boolean>>;
}

// The General page's state. SettingsModal calls this rather than the page
// itself, so the state (drafts, in-progress downloads, the index status poll)
// lives as long as Settings is open, not just while this page is shown.
export function useGeneralSettings({
  electron,
  workspaceRoot,
  saveBackendSettings,
  elevenLabsKey,
  setKeysSaved,
}: UseGeneralSettingsOptions) {
  const { choice: theme, setTheme } = useTheme();
  const browserBridge = useMemo(getBrowserBridge, []);
  const systemPrompt = useSystemPromptSettings();
  const browsingData = useBrowsingDataSettings();
  const voice = useVoiceSettings({ electron, elevenLabsKey, setKeysSaved });
  const editor = useEditorSettings();
  const agent = useAgentSettings(saveBackendSettings);
  const indexing = useIndexingSettings({ electron, workspaceRoot, saveBackendSettings });
  const inlineCompletions = useInlineCompletionSettings(saveBackendSettings);

  // Fill the page from the stored settings; called by SettingsModal's load.
  function applySettings(s: StoredSettings) {
    voice.applySettings(s);
    agent.applySettings(s);
    indexing.applySettings(s);
    inlineCompletions.applySettings(s);
  }

  return {
    applySettings,
    theme,
    setTheme,
    browserBridge,
    systemPrompt,
    browsingData,
    voice,
    editor,
    agent,
    indexing,
    inlineCompletions,
  };
}

export type GeneralSettings = ReturnType<typeof useGeneralSettings>;

interface GeneralPageProps {
  settings: GeneralSettings;
  voiceDiagnostics?: VoiceDiagnostics;
}

export function GeneralPage({ settings, voiceDiagnostics }: GeneralPageProps) {
  const { t: tr } = useT();
  const { theme, setTheme, browserBridge } = settings;

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-[var(--m-border-subtle)] bg-[var(--m-surface)] px-5 py-4">
        <div className="flex items-center gap-4">
          <MarvenLogo size={44} />
          <div>
            <div className="flex items-baseline gap-2">
              <span className="text-[16px] font-semibold text-[var(--m-text)]">
                Marven
              </span>
              <span className="rounded-sm border border-[var(--m-accent)]/30 bg-[var(--m-accent)]/10 px-2 py-0.5 font-mono text-[12px] text-[var(--m-accent)]">
                v{packageJson.version}
              </span>
            </div>
            <p className="mt-0.5 text-[12px] text-[var(--m-text-muted)]">
              {tr("settings.general.aboutBlurb")}
            </p>
          </div>
        </div>
      </div>

      {/* System prompt — added to every chat */}
      <SystemPromptSection settings={settings.systemPrompt} />

      {/* In-app browser data */}
      {browserBridge && <BrowsingDataSection browserBridge={browserBridge} settings={settings.browsingData} />}

      {/* Theme selector — visual preview tiles */}
      <AppearanceSection theme={theme} setTheme={setTheme} />

      <VoiceSection settings={settings.voice} voiceDiagnostics={voiceDiagnostics} />

      {/* Format on save toggle */}
      <EditorSection settings={settings.editor} />

      <AgentSection settings={settings.agent} browserBridge={browserBridge} />

      {/* Codebase Indexing */}
      <IndexingSection settings={settings.indexing} />

      {/* Inline Completions */}
      <InlineCompletionsSection settings={settings.inlineCompletions} />

      <BackupSection appVersion={packageJson.version} />
    </div>
  );
}
