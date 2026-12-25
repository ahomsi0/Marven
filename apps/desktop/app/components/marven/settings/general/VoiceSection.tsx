"use client";

import { useState, type Dispatch, type SetStateAction } from "react";
import { PUSH_TO_TALK_KEYS, parsePushToTalkKey, type PushToTalkKey } from "@/lib/voice/pushToTalk";
import { parseVoiceLanguage, type VoiceLanguage } from "@/lib/voice/language";
import { getLocalSttPipeline, setLocalSttModel, isNativeSttModel, parseLocalSttModel, DEFAULT_LOCAL_STT_MODEL, type LocalSttModel, type LocalSttProgress } from "@/lib/localStt";
import { useT } from "@/lib/i18n";
import { CheckIcon } from "../../Icons";
import { LocalSttModelPicker } from "../../LocalSttModelPicker";
import { VoiceDiagnosticsCard } from "../VoiceDiagnosticsCard";
import type { SettingsElectron, StoredSettings, SttProviderId, TtsProviderId, VoiceDiagnostics } from "../types";

type LocalModelId = LocalSttModel;

const TTS_PROVIDER_OPTIONS = [
  { id: "system", labelKey: "system", hintKey: "systemHint" },
  { id: "elevenlabs", labelKey: null, hintKey: "elevenLabsHint" },
] as const satisfies ReadonlyArray<{ id: TtsProviderId; labelKey: string | null; hintKey: string }>;

interface UseVoiceSettingsOptions {
  electron: SettingsElectron | null;
  // The ElevenLabs key from Settings → Speech APIs, sent along with a voice test.
  elevenLabsKey: string;
  // Saving the ElevenLabs voice flashes the shared "keys saved" state.
  setKeysSaved: Dispatch<SetStateAction<boolean>>;
}

// Called by SettingsModal, which fills it from the stored settings (see
// applySettings) and keeps it while other pages are shown.
export function useVoiceSettings({ electron, elevenLabsKey, setKeysSaved }: UseVoiceSettingsOptions) {
  const { t: tr } = useT();
  // STT provider preference + model status — surfaced under General → Voice.
  // Default to "local" so first-time users get an offline-capable experience
  // without needing to plug in a Groq API key first.
  const [sttProvider, setSttProvider] = useState<SttProviderId>("local");
  const [ttsProvider, setTtsProvider] = useState<TtsProviderId>("system");
  const [elevenLabsVoiceId, setElevenLabsVoiceId] = useState("JBFqnCBsd6RMkjVDRZzb");
  const [elevenLabsModel, setElevenLabsModel] = useState("eleven_flash_v2_5");
  const [voiceTestStatus, setVoiceTestStatus] = useState<string | null>(null);
  const [customWakeWord, setCustomWakeWord] = useState<string>("");
  const [customWakeWordSaved, setCustomWakeWordSaved] = useState(false);
  const [pushToTalkKey, setPushToTalkKey] = useState<PushToTalkKey>("off");
  const [voiceLanguage, setVoiceLanguage] = useState<VoiceLanguage>("en");
  const [localModel, setLocalModel] = useState<LocalModelId>(DEFAULT_LOCAL_STT_MODEL);
  const [modelStatus, setModelStatus] = useState<string | null>(null);
  const [modelLoading, setModelLoading] = useState(false);

  function applySettings(s: StoredSettings) {
    if (s.voiceSttProvider === "groq") setSttProvider("groq");
    else setSttProvider("local");
    setTtsProvider(s.voiceTtsProvider === "elevenlabs" ? "elevenlabs" : "system");
    setElevenLabsVoiceId(s.elevenLabsVoiceId || "JBFqnCBsd6RMkjVDRZzb");
    setElevenLabsModel(s.elevenLabsModel || "eleven_flash_v2_5");
    setLocalModel(parseLocalSttModel(s.voiceLocalModel));
    setCustomWakeWord(s.customWakeWord ?? "");
    setPushToTalkKey(parsePushToTalkKey(s.pushToTalkKey));
    setVoiceLanguage(parseVoiceLanguage(s.voiceLanguage));
  }

  async function handleSttProviderChange(choice: SttProviderId) {
    setSttProvider(choice);
    setModelStatus(null);
    if (electron) {
      await electron.saveSettings({ voiceSttProvider: choice });
    }
    // Let useVoice (and any other listeners) pick up the change without
    // requiring a full app reload.
    window.dispatchEvent(new CustomEvent("marven:settings-changed"));
  }

  async function handleTtsProviderChange(choice: TtsProviderId) {
    setTtsProvider(choice);
    if (electron) {
      await electron.saveSettings({ voiceTtsProvider: choice });
    }
    window.dispatchEvent(new CustomEvent("marven:settings-changed"));
  }

  async function handleSaveElevenLabsVoice() {
    if (!electron) return;
    await electron.saveSettings({
      elevenLabsVoiceId: elevenLabsVoiceId.trim() || "JBFqnCBsd6RMkjVDRZzb",
      elevenLabsModel: elevenLabsModel.trim() || "eleven_flash_v2_5",
    });
    window.dispatchEvent(new CustomEvent("marven:settings-changed"));
    setKeysSaved(true);
    setTimeout(() => setKeysSaved(false), 2000);
  }

  async function handleTestVoice() {
    if (!electron) return;
    setVoiceTestStatus(tr("settings.status.preparingSample"));
    try {
      await electron.saveSettings({
        voiceTtsProvider: ttsProvider,
        elevenLabsApiKey: elevenLabsKey.trim(),
        elevenLabsVoiceId: elevenLabsVoiceId.trim() || "JBFqnCBsd6RMkjVDRZzb",
        elevenLabsModel: elevenLabsModel.trim() || "eleven_flash_v2_5",
      });
      window.dispatchEvent(new CustomEvent("marven:settings-changed"));
      const res = await fetch("/api/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "Marven voice check. Systems are online." }),
      });
      if (!res.ok) throw new Error(await res.text().catch(() => `TTS ${res.status}`));
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audio.onended = () => {
        URL.revokeObjectURL(url);
        setVoiceTestStatus(tr("settings.status.samplePlayed"));
        setTimeout(() => setVoiceTestStatus(null), 2500);
      };
      audio.onerror = () => {
        URL.revokeObjectURL(url);
        setVoiceTestStatus(tr("settings.status.couldNotPlay"));
      };
      await audio.play();
      setVoiceTestStatus(tr("settings.status.playingSample"));
    } catch (err) {
      setVoiceTestStatus(err instanceof Error ? err.message : tr("settings.status.voiceTestFailed"));
    }
  }

  async function handleLocalModelChange(choice: LocalModelId) {
    setLocalModel(choice);
    setModelStatus(null);
    if (electron) {
      await electron.saveSettings({ voiceLocalModel: choice });
    }
    window.dispatchEvent(new CustomEvent("marven:settings-changed"));
  }

  async function handlePushToTalkKeyChange(next: PushToTalkKey) {
    setPushToTalkKey(next);
    if (!electron) return;
    await electron.saveSettings({ pushToTalkKey: next });
    window.dispatchEvent(new CustomEvent("marven:settings-changed"));
  }

  async function handleVoiceLanguageChange(next: VoiceLanguage) {
    setVoiceLanguage(next);
    if (!electron) return;
    await electron.saveSettings({ voiceLanguage: next });
    window.dispatchEvent(new CustomEvent("marven:settings-changed"));
  }

  async function handleSaveCustomWakeWord() {
    if (!electron) return;
    await electron.saveSettings({ customWakeWord: customWakeWord.trim() });
    window.dispatchEvent(new CustomEvent("marven:settings-changed"));
    setCustomWakeWordSaved(true);
    setTimeout(() => setCustomWakeWordSaved(false), 2000);
  }

  async function handlePreloadModel() {
    if (modelLoading) return;
    setModelLoading(true);
    setModelStatus(tr("settings.status.preparingModel"));
    try {
      setLocalSttModel(localModel);
      await getLocalSttPipeline((p: LocalSttProgress) => {
        if (p.status === "downloading" && p.total) {
          const pct = Math.round(((p.loaded ?? 0) / p.total) * 100);
          const mb  = ((p.loaded ?? 0) / 1024 / 1024).toFixed(1);
          const tot = (p.total / 1024 / 1024).toFixed(1);
          const file = p.file ? ` ${p.file}` : "";
          setModelStatus(tr("settings.status.downloading", { file, pct, mb, total: tot }));
        } else if (p.status === "loading") {
          setModelStatus(p.message ?? tr("settings.status.loadingModel"));
        } else if (p.status === "ready") {
          setModelStatus(tr("settings.status.readyOffline"));
        } else if (p.status === "error") {
          setModelStatus(p.message ? tr("settings.status.error", { message: p.message }) : tr("settings.status.failedModel"));
        }
      });
      setModelStatus(tr("settings.status.readyOffline"));
    } catch (err) {
      setModelStatus(err instanceof Error ? tr("settings.status.error", { message: err.message }) : tr("settings.status.failedModel"));
    } finally {
      setModelLoading(false);
    }
  }

  return {
    hasElectron: !!electron,
    applySettings,
    sttProvider,
    ttsProvider,
    elevenLabsVoiceId,
    setElevenLabsVoiceId,
    elevenLabsModel,
    setElevenLabsModel,
    voiceTestStatus,
    customWakeWord,
    setCustomWakeWord,
    customWakeWordSaved,
    setCustomWakeWordSaved,
    pushToTalkKey,
    voiceLanguage,
    localModel,
    modelStatus,
    modelLoading,
    handleSttProviderChange,
    handleTtsProviderChange,
    handleSaveElevenLabsVoice,
    handleTestVoice,
    handleLocalModelChange,
    handlePushToTalkKeyChange,
    handleVoiceLanguageChange,
    handleSaveCustomWakeWord,
    handlePreloadModel,
  };
}

export type VoiceSettings = ReturnType<typeof useVoiceSettings>;

interface VoiceSectionProps {
  settings: VoiceSettings;
  voiceDiagnostics?: VoiceDiagnostics;
}

export function VoiceSection({ settings, voiceDiagnostics }: VoiceSectionProps) {
  const { t: tr } = useT();
  const {
    hasElectron,
    sttProvider,
    ttsProvider,
    elevenLabsVoiceId,
    setElevenLabsVoiceId,
    elevenLabsModel,
    setElevenLabsModel,
    voiceTestStatus,
    customWakeWord,
    setCustomWakeWord,
    customWakeWordSaved,
    setCustomWakeWordSaved,
    pushToTalkKey,
    voiceLanguage,
    localModel,
    modelStatus,
    modelLoading,
    handleSttProviderChange,
    handleTtsProviderChange,
    handleSaveElevenLabsVoice,
    handleTestVoice,
    handleLocalModelChange,
    handlePushToTalkKeyChange,
    handleVoiceLanguageChange,
    handleSaveCustomWakeWord,
    handlePreloadModel,
  } = settings;

  return (
    <>
      <div>
        <h3 className="mb-1 text-[13px] font-medium text-[var(--m-text)]">{tr("settings.general.speechOutput")}</h3>
        <p className="mb-3 text-[12px] text-[var(--m-text-faint)]">
          {tr("settings.general.speechOutputHint")}
        </p>
        <div className="grid grid-cols-2 gap-3">
          {TTS_PROVIDER_OPTIONS.map((opt) => {
            const active = ttsProvider === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => handleTtsProviderChange(opt.id)}
                aria-pressed={active}
                className={`flex flex-col gap-1.5 rounded-lg border-2 p-3 text-start transition-all ${
                  active
                    ? "border-[var(--m-accent)] bg-[var(--m-accent)]/5"
                    : "border-[var(--m-border)] hover:border-[var(--m-text-faint)]"
                }`}
              >
                <span className={`text-[12px] font-medium ${active ? "text-[var(--m-accent)]" : "text-[var(--m-text)]"}`}>
                  {opt.labelKey ? tr(`settings.tts.${opt.labelKey}`) : "ElevenLabs"}
                </span>
                <span className="text-[12px] text-[var(--m-text-faint)]">{tr(`settings.tts.${opt.hintKey}`)}</span>
              </button>
            );
          })}
        </div>
        {ttsProvider === "elevenlabs" && (
          <div className="mt-3 space-y-2 rounded-lg border border-[var(--m-border-subtle)] bg-[var(--m-surface)] p-3">
            <div>
              <label className="mb-1 block text-[12px] uppercase tracking-wider text-[var(--m-text-faint)]">
                {tr("settings.general.voiceId")}
              </label>
              <input
                type="text"
                value={elevenLabsVoiceId}
                onChange={(e) => setElevenLabsVoiceId(e.target.value)}
                placeholder="JBFqnCBsd6RMkjVDRZzb"
                disabled={!hasElectron}
                className="w-full rounded-md border border-[var(--m-border)] bg-[var(--m-bg)] px-2 py-1 text-[12px] text-[var(--m-text)] placeholder-[var(--m-text-faint)] outline-none focus:border-[var(--m-text-faint)]"
              />
            </div>
            <div className="flex items-end gap-2">
              <div className="min-w-0 flex-1">
                <label className="mb-1 block text-[12px] uppercase tracking-wider text-[var(--m-text-faint)]">
                  {tr("settings.general.model")}
                </label>
                <input
                  type="text"
                  value={elevenLabsModel}
                  onChange={(e) => setElevenLabsModel(e.target.value)}
                  placeholder="eleven_flash_v2_5"
                  disabled={!hasElectron}
                  className="w-full rounded-md border border-[var(--m-border)] bg-[var(--m-bg)] px-2 py-1 text-[12px] text-[var(--m-text)] placeholder-[var(--m-text-faint)] outline-none focus:border-[var(--m-text-faint)]"
                />
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleSaveElevenLabsVoice}
                  disabled={!hasElectron}
                  className="rounded-md border border-[var(--m-accent)]/30 bg-[var(--m-accent)]/10 px-2.5 py-1 text-[12px] text-[var(--m-accent)] transition-colors hover:bg-[var(--m-accent)]/15 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {tr("settings.general.saveVoice")}
                </button>
                <button
                  type="button"
                  onClick={handleTestVoice}
                  disabled={!hasElectron}
                  className="rounded-md border border-[var(--m-border)] bg-[var(--m-surface-2)] px-2.5 py-1 text-[12px] text-[var(--m-text-muted)] transition-colors hover:border-[var(--m-text-faint)] hover:text-[var(--m-text)] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {tr("settings.general.test")}
                </button>
              </div>
            </div>
            <p className="text-[12px] text-[var(--m-text-muted)]">
              {tr("settings.general.elevenLabsHint")}
            </p>
            {voiceTestStatus && (
              <p className="text-[12px] text-[var(--m-accent)]">{voiceTestStatus}</p>
            )}
          </div>
        )}
      </div>

      {/* Voice recognition — picks where "Hey Marven" audio is
          transcribed. Local uses Whisper-tiny.en in-browser via
          transformers.js (no key required, model downloads once). */}
      <div>
        <h3 className="mb-1 text-[13px] font-medium text-[var(--m-text)]">{tr("settings.general.voiceRecognition")}</h3>
        <p className="mb-3 text-[12px] text-[var(--m-text-faint)]">
          {tr("settings.general.voiceRecognitionHint")}
        </p>
        <div className="grid grid-cols-2 gap-3">
          {([
            {
              id: "local" as const,
              label: tr("settings.general.sttLocal"),
              hint: tr("settings.general.sttLocalHint"),
              icon: (
                <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}>
                  <rect x="3" y="4" width="18" height="12" rx="2" />
                  <path strokeLinecap="round" d="M8 20h8M12 16v4" />
                </svg>
              ),
            },
            {
              id: "groq" as const,
              label: tr("settings.general.sttGroq"),
              hint: tr("settings.general.sttGroqHint"),
              icon: (
                <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M3 15a4 4 0 014-4 5 5 0 019.584-1A4.5 4.5 0 0119 19H7a4 4 0 01-4-4z" />
                </svg>
              ),
            },
          ]).map((opt) => {
            const active = sttProvider === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => handleSttProviderChange(opt.id)}
                aria-pressed={active}
                className={`flex flex-col gap-1.5 rounded-lg border-2 p-3 text-start transition-all ${
                  active
                    ? "border-[var(--m-accent)] bg-[var(--m-accent)]/5"
                    : "border-[var(--m-border)] hover:border-[var(--m-text-faint)]"
                }`}
              >
                <span className={`flex items-center gap-2 text-[12px] font-medium ${active ? "text-[var(--m-accent)]" : "text-[var(--m-text)]"}`}>
                  {opt.icon}
                  {opt.label}
                </span>
                <span className="text-[12px] text-[var(--m-text-faint)]">{opt.hint}</span>
              </button>
            );
          })}
        </div>
        {sttProvider === "local" && (
          <>
            <LocalSttModelPicker value={localModel} onChange={handleLocalModelChange} />
            {!isNativeSttModel(localModel) && (
              <div className="mt-2 flex items-center justify-between gap-2">
                <p className="text-[12px] text-[var(--m-text-muted)]">
                  {modelStatus ?? tr("settings.general.modelDownloads")}
                </p>
                <button
                  type="button"
                  onClick={handlePreloadModel}
                  disabled={modelLoading}
                  className="shrink-0 rounded-md border border-[var(--m-accent)]/30 bg-[var(--m-accent)]/10 px-2.5 py-1 text-[12px] text-[var(--m-accent)] transition-colors hover:bg-[var(--m-accent)]/15 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {modelLoading ? tr("settings.general.loading") : tr("settings.general.preloadModel")}
                </button>
              </div>
            )}
          </>
        )}
        {sttProvider === "groq" && (
          <p className="mt-2 text-[12px] text-[var(--m-text-muted)]">
            {tr("settings.general.groqSttHint")}
          </p>
        )}
        <div className="mt-4 flex items-center justify-between py-2">
          <div>
            <p className="text-[12px] text-[var(--m-text)]">{tr("settings.general.customWakeWord")}</p>
            <p className="text-[12px] text-[var(--m-text-faint)]">
              {tr("settings.general.customWakeWordHint")}
            </p>
          </div>
          <div className="ms-4 flex items-center gap-1.5">
            <input
              type="text"
              value={customWakeWord}
              onChange={(e) => { setCustomWakeWord(e.target.value); setCustomWakeWordSaved(false); }}
              onKeyDown={(e) => { if (e.key === "Enter") handleSaveCustomWakeWord(); }}
              placeholder={tr("settings.general.customWakeWordPlaceholder")}
              className="w-36 rounded-md border border-[var(--m-border)] bg-[var(--m-bg)] px-2 py-1 text-[12px] text-[var(--m-text)] placeholder-[var(--m-text-faint)] outline-none focus:border-[var(--m-text-faint)]"
            />
            <button
              type="button"
              onClick={handleSaveCustomWakeWord}
              className={`shrink-0 rounded-md px-2 py-1 text-[12px] font-medium transition-all ${
                customWakeWordSaved
                  ? "bg-[var(--m-success)]/20 text-[var(--m-success)]"
                  : "bg-[var(--m-accent-soft)] text-[var(--m-accent)] hover:bg-[var(--m-accent)]/20"
              }`}
            >
              {customWakeWordSaved ? <span className="inline-flex items-center gap-1">{tr("settings.saved")} <CheckIcon className="h-3 w-3" /></span> : tr("settings.save")}
            </button>
          </div>
        </div>
        <div className="mt-2 flex items-center justify-between py-2">
          <div>
            <p className="text-[12px] text-[var(--m-text)]">{tr("settings.general.pushToTalk")}</p>
            <p className="text-[12px] text-[var(--m-text-faint)]">{tr("settings.general.pushToTalkHint")}</p>
          </div>
          <select
            value={pushToTalkKey}
            onChange={(e) => void handlePushToTalkKeyChange(parsePushToTalkKey(e.target.value))}
            className="ms-4 rounded-md border border-[var(--m-border)] bg-[var(--m-bg)] px-2 py-1 text-[12px] text-[var(--m-text)] outline-none focus:border-[var(--m-text-faint)]"
          >
            {PUSH_TO_TALK_KEYS.map((k) => (
              <option key={k} value={k}>
                {k === "off" ? tr("settings.general.pushToTalkOff")
                  : k === "AltRight" ? tr("settings.general.pushToTalkAltRight")
                  : k === "ControlRight" ? tr("settings.general.pushToTalkControlRight")
                  : k}
              </option>
            ))}
          </select>
        </div>
        <div className="mt-2 flex items-center justify-between py-2">
          <div>
            <p className="text-[12px] text-[var(--m-text)]">{tr("settings.general.voiceLanguage")}</p>
            <p className="text-[12px] text-[var(--m-text-faint)]">{tr("settings.general.voiceLanguageHint")}</p>
          </div>
          <select
            value={voiceLanguage}
            onChange={(e) => void handleVoiceLanguageChange(parseVoiceLanguage(e.target.value))}
            className="ms-4 rounded-md border border-[var(--m-border)] bg-[var(--m-bg)] px-2 py-1 text-[12px] text-[var(--m-text)] outline-none focus:border-[var(--m-text-faint)]"
          >
            <option value="en">{tr("settings.general.voiceLanguageEn")}</option>
            <option value="ar">{tr("settings.general.voiceLanguageAr")}</option>
            <option value="auto">{tr("settings.general.voiceLanguageAuto")}</option>
          </select>
        </div>
        {voiceDiagnostics && <VoiceDiagnosticsCard d={voiceDiagnostics} />}
      </div>
    </>
  );
}
