"use client";

import { useRef, useState } from "react";
import { PUSH_TO_TALK_KEYS, parsePushToTalkKey, type PushToTalkKey } from "@/lib/voice/pushToTalk";
import { parseVoiceLanguage, type VoiceLanguage } from "@/lib/voice/language";
import { getLocalSttPipeline, setLocalSttModel, isNativeSttModel, parseLocalSttModel, DEFAULT_LOCAL_STT_MODEL, type LocalSttModel, type LocalSttProgress } from "@/lib/localStt";
import { useT } from "@/lib/i18n";
import { addWakeWords, storedWakeWords } from "@/lib/voice/wakeWords";
import { asksForModel, setAsksForModel } from "@/lib/usableModels";
import { useSavedFields } from "@/hooks/useSavedFields";
import { Dropdown } from "../../Dropdown";
import { Icon } from "../../Icons";
import { LocalSttModelPicker } from "../../LocalSttModelPicker";
import { Group, Row, Switch } from "../primitives";
import { choiceClass, fieldClass, fieldHint, inputClass, labelClass, mainButton, quietButton, rowsClass } from "../styles";
import { VoiceDiagnosticsCard } from "../VoiceDiagnosticsCard";
import { MicrophoneSection } from "./MicrophoneSection";
import type { SettingsElectron, StoredSettings, SttProviderId, TtsProviderId, VoiceDiagnostics } from "../types";

type LocalModelId = LocalSttModel;

const TTS_PROVIDER_OPTIONS = [
  { id: "system", labelKey: "system", hintKey: "systemHint" },
  { id: "elevenlabs", labelKey: null, hintKey: "elevenLabsHint" },
] as const satisfies ReadonlyArray<{ id: TtsProviderId; labelKey: string | null; hintKey: string }>;

const DEFAULT_VOICE_ID = "JBFqnCBsd6RMkjVDRZzb";
const DEFAULT_VOICE_MODEL = "eleven_flash_v2_5";

// Called by SettingsModal, which fills it from the stored settings (see
// applySettings) and keeps it while other pages are shown.
export function useVoiceSettings(electron: SettingsElectron | null) {
  const { t: tr } = useT();
  // STT provider preference + model status — surfaced under General → Voice.
  // Default to "local" so first-time users get an offline-capable experience
  // without needing to plug in a Groq API key first.
  const [sttProvider, setSttProvider] = useState<SttProviderId>("local");
  const [ttsProvider, setTtsProvider] = useState<TtsProviderId>("system");
  const [wakeWords, setWakeWords] = useState<string[]>([]);
  // Also right away in a ref: saving needs the list as it is, not as last shown.
  const wakeWordsRef = useRef(wakeWords);
  const showWakeWords = (words: string[]) => {
    wakeWordsRef.current = words;
    setWakeWords(words);
  };
  const typed = useSavedFields(
    { elevenLabsVoiceId: DEFAULT_VOICE_ID, elevenLabsModel: DEFAULT_VOICE_MODEL, newWakeWord: "" },
    {
      save: async (patch) => {
        if (!electron) return;
        const words = addWakeWords(wakeWordsRef.current, patch.newWakeWord ?? "");
        const added = words.length > wakeWordsRef.current.length;
        if (added) showWakeWords(words);
        const settings = {
          ...(patch.elevenLabsVoiceId !== undefined && { elevenLabsVoiceId: patch.elevenLabsVoiceId.trim() || DEFAULT_VOICE_ID }),
          ...(patch.elevenLabsModel !== undefined && { elevenLabsModel: patch.elevenLabsModel.trim() || DEFAULT_VOICE_MODEL }),
          ...(added && { customWakeWords: words }),
        };
        if (Object.keys(settings).length === 0) return;
        await electron.saveSettings(settings);
        window.dispatchEvent(new CustomEvent("marven:settings-changed"));
      },
    },
  );
  const { elevenLabsVoiceId, elevenLabsModel, newWakeWord } = typed.fields;
  // The voice fields were just saved, for their button to say so.
  const [justSaved, setJustSaved] = useState(false);
  const [voiceTestStatus, setVoiceTestStatus] = useState<string | null>(null);
  const [pushToTalkKey, setPushToTalkKey] = useState<PushToTalkKey>("off");
  const [voiceLanguage, setVoiceLanguage] = useState<VoiceLanguage>("en");
  const [localModel, setLocalModel] = useState<LocalModelId>(DEFAULT_LOCAL_STT_MODEL);
  const [modelStatus, setModelStatus] = useState<string | null>(null);
  const [modelLoading, setModelLoading] = useState(false);

  function applySettings(s: StoredSettings) {
    if (s.voiceSttProvider === "groq") setSttProvider("groq");
    else setSttProvider("local");
    setTtsProvider(s.voiceTtsProvider === "elevenlabs" ? "elevenlabs" : "system");
    typed.load({
      elevenLabsVoiceId: s.elevenLabsVoiceId || DEFAULT_VOICE_ID,
      elevenLabsModel: s.elevenLabsModel || DEFAULT_VOICE_MODEL,
    });
    showWakeWords(storedWakeWords(s));
    setAskModel(asksForModel());
    setLocalModel(parseLocalSttModel(s.voiceLocalModel));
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

  /** Saves the typed fields; `button` says "Saved" even when leaving the field had saved them already. */
  async function saveTyped(button = false) {
    if (!electron) return;
    if (!(await typed.saveAll()) && !button) return;
    setJustSaved(true);
    setTimeout(() => setJustSaved(false), 2000);
  }

  /** Adds what was typed to the wake words. What can't be one stays in the field. */
  async function addWakeWord() {
    if (!electron || addWakeWords([], newWakeWord).length === 0) return;
    await typed.saveAll();
    typed.load({ newWakeWord: "" });
  }

  // Read as Settings opens: "Don't ask again" turns it off elsewhere.
  const [askModel, setAskModel] = useState(true);
  function changeAskModel(on: boolean) {
    setAskModel(on);
    setAsksForModel(on);
  }

  const teachWakeWord = (word: string) => keepWakeWords(addWakeWords(wakeWordsRef.current, word));
  const removeWakeWord = (word: string) => keepWakeWords(wakeWordsRef.current.filter((w) => w !== word));
  async function keepWakeWords(words: string[]) {
    if (!electron) return;
    showWakeWords(words);
    await electron.saveSettings({ customWakeWords: wakeWordsRef.current });
    window.dispatchEvent(new CustomEvent("marven:settings-changed"));
  }

  async function handleTestVoice() {
    if (!electron) return;
    setVoiceTestStatus(tr("settings.status.preparingSample"));
    try {
      await electron.saveSettings({ voiceTtsProvider: ttsProvider });
      await typed.saveAll();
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
    elevenLabsModel,
    setTyped: typed.set,
    voiceTestStatus,
    wakeWords,
    newWakeWord,
    addWakeWord,
    removeWakeWord,
    teachWakeWord,
    askModel,
    changeAskModel,
    justSaved,
    pushToTalkKey,
    voiceLanguage,
    localModel,
    modelStatus,
    modelLoading,
    handleSttProviderChange,
    handleTtsProviderChange,
    saveTyped,
    handleTestVoice,
    handleLocalModelChange,
    handlePushToTalkKeyChange,
    handleVoiceLanguageChange,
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
    elevenLabsModel,
    setTyped,
    voiceTestStatus,
    wakeWords,
    newWakeWord,
    addWakeWord,
    removeWakeWord,
    teachWakeWord,
    askModel,
    changeAskModel,
    justSaved,
    pushToTalkKey,
    voiceLanguage,
    localModel,
    modelStatus,
    modelLoading,
    handleSttProviderChange,
    handleTtsProviderChange,
    saveTyped,
    handleTestVoice,
    handleLocalModelChange,
    handlePushToTalkKeyChange,
    handleVoiceLanguageChange,
    handlePreloadModel,
  } = settings;

  const savedLabel = <>{tr("settings.saved")} <Icon name="check" className="h-3.5 w-3.5" /></>;

  return (
    <>
      <MicrophoneSection onTeach={hasElectron ? (word) => void teachWakeWord(word) : undefined} />
      <Group title={tr("settings.general.speechOutput")} hint={tr("settings.general.speechOutputHint")}>
        <div className="grid grid-cols-2 gap-3">
          {TTS_PROVIDER_OPTIONS.map((opt) => {
            const active = ttsProvider === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => handleTtsProviderChange(opt.id)}
                aria-pressed={active}
                className={`flex flex-col gap-0.5 px-3.5 py-3 ${choiceClass(active)}`}
              >
                <span className="text-row font-medium text-[var(--m-text)]">
                  {opt.labelKey ? tr(`settings.tts.${opt.labelKey}`) : "ElevenLabs"}
                </span>
                <span className="text-caption text-[var(--m-text-muted)]">{tr(`settings.tts.${opt.hintKey}`)}</span>
              </button>
            );
          })}
        </div>
        {ttsProvider === "elevenlabs" && (
          <div className="mt-5 space-y-4">
            <div>
              <label htmlFor="elevenlabs-voice" className={labelClass}>{tr("settings.general.voiceId")}</label>
              <input
                id="elevenlabs-voice"
                type="text"
                value={elevenLabsVoiceId}
                onChange={(e) => setTyped("elevenLabsVoiceId", e.target.value)}
                onBlur={() => void saveTyped()}
                placeholder="JBFqnCBsd6RMkjVDRZzb"
                disabled={!hasElectron}
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="elevenlabs-model" className={labelClass}>{tr("settings.general.model")}</label>
              <input
                id="elevenlabs-model"
                type="text"
                value={elevenLabsModel}
                onChange={(e) => setTyped("elevenLabsModel", e.target.value)}
                onBlur={() => void saveTyped()}
                placeholder="eleven_flash_v2_5"
                disabled={!hasElectron}
                className={inputClass}
              />
              <p className={fieldHint}>{tr("settings.general.elevenLabsHint")}</p>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              {voiceTestStatus && <p role="status" className="min-w-0 flex-1 text-ui text-[var(--m-text-muted)]">{voiceTestStatus}</p>}
              <button type="button" onClick={handleTestVoice} disabled={!hasElectron} className={quietButton}>
                {tr("settings.general.test")}
              </button>
              <button type="button" onClick={() => void saveTyped(true)} disabled={!hasElectron} className={mainButton}>
                {justSaved ? savedLabel : tr("settings.general.saveVoice")}
              </button>
            </div>
          </div>
        )}
      </Group>

      {/* Picks where "Hey Marven" audio is transcribed. Local runs a model on
          this computer (no key required, it downloads once). */}
      <Group title={tr("settings.general.voiceRecognition")} hint={tr("settings.general.voiceRecognitionHint")}>
        <div className="grid grid-cols-2 gap-3">
          {([
            { id: "local", label: tr("settings.general.sttLocal"), hint: tr("settings.general.sttLocalHint"), icon: "cpu" },
            { id: "groq", label: tr("settings.general.sttGroq"), hint: tr("settings.general.sttGroqHint"), icon: "cloud" },
          ] as const).map((opt) => {
            const active = sttProvider === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => handleSttProviderChange(opt.id)}
                aria-pressed={active}
                className={`flex flex-col gap-0.5 px-3.5 py-3 ${choiceClass(active)}`}
              >
                <span className="flex items-center gap-2 text-row font-medium text-[var(--m-text)]">
                  <Icon name={opt.icon} className={active ? "text-[var(--m-accent)]" : "text-[var(--m-text-muted)]"} />
                  {opt.label}
                </span>
                <span className="text-caption text-[var(--m-text-muted)]">{opt.hint}</span>
              </button>
            );
          })}
        </div>
        {sttProvider === "local" && (
          <>
            <LocalSttModelPicker value={localModel} onChange={handleLocalModelChange} />
            {!isNativeSttModel(localModel) && (
              <div className="mt-3 flex items-center justify-between gap-4">
                <p className="min-w-0 text-ui text-[var(--m-text-muted)]">{modelStatus ?? tr("settings.general.modelDownloads")}</p>
                <button type="button" onClick={handlePreloadModel} disabled={modelLoading} className={quietButton}>
                  {modelLoading ? tr("settings.general.loading") : tr("settings.general.preloadModel")}
                </button>
              </div>
            )}
          </>
        )}
        {sttProvider === "groq" && (
          <p className="mt-3 text-ui text-[var(--m-text-muted)]">{tr("settings.general.groqSttHint")}</p>
        )}
        <div className={`mt-7 ${rowsClass}`}>
          <Row id="ask-model-label" label={tr("settings.general.askModel")} hint={tr("settings.general.askModelHint")}>
            <Switch labelledBy="ask-model-label" checked={askModel} onChange={changeAskModel} />
          </Row>
          <div>
            <Row id="wake-words-label" label={tr("settings.general.customWakeWord")} hint={tr("settings.general.customWakeWordHint")}>
              <input
                type="text"
                aria-labelledby="wake-words-label"
                value={newWakeWord}
                onChange={(e) => setTyped("newWakeWord", e.target.value)}
                onBlur={() => void addWakeWord()}
                onKeyDown={(e) => { if (e.key === "Enter") void addWakeWord(); }}
                placeholder={tr("settings.general.customWakeWordPlaceholder")}
                className={`w-36 ${fieldClass}`}
              />
              <button type="button" onClick={() => void addWakeWord()} className={quietButton}>
                {tr("settings.general.addWakeWord")}
              </button>
            </Row>
            {wakeWords.length > 0 && (
              <ul aria-labelledby="wake-words-label" className="mt-3 flex flex-wrap gap-2">
                {wakeWords.map((word) => (
                  <li key={word} className="flex max-w-full items-center gap-1 rounded-lg bg-[var(--m-surface-2)] py-1 pl-2.5 pr-1 text-ui text-[var(--m-text)] rtl:pl-1 rtl:pr-2.5">
                    <bdi className="truncate">{word}</bdi>
                    <button
                      type="button"
                      aria-label={tr("settings.general.removeWakeWord", { word })}
                      onClick={() => void removeWakeWord(word)}
                      className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-[var(--m-text-muted)] hover:bg-[var(--m-surface-3)] hover:text-[var(--m-text)]"
                    >
                      <Icon name="x" className="h-3 w-3" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <Row id="push-to-talk-label" label={tr("settings.general.pushToTalk")} hint={tr("settings.general.pushToTalkHint")}>
            <Dropdown<PushToTalkKey>
              aria-labelledby="push-to-talk-label"
              value={pushToTalkKey}
              onChange={(k) => void handlePushToTalkKeyChange(k)}
              options={PUSH_TO_TALK_KEYS.map((k) => ({
                value: k,
                label: k === "off" ? tr("settings.general.pushToTalkOff")
                  : k === "AltRight" ? tr("settings.general.pushToTalkAltRight")
                  : k === "ControlRight" ? tr("settings.general.pushToTalkControlRight")
                  : k,
              }))}
              className="w-44"
            />
          </Row>
          <Row id="voice-language-label" label={tr("settings.general.voiceLanguage")} hint={tr("settings.general.voiceLanguageHint")}>
            <Dropdown<VoiceLanguage>
              aria-labelledby="voice-language-label"
              value={voiceLanguage}
              onChange={(l) => void handleVoiceLanguageChange(l)}
              options={[
                { value: "en", label: tr("settings.general.voiceLanguageEn") },
                { value: "ar", label: tr("settings.general.voiceLanguageAr") },
                { value: "auto", label: tr("settings.general.voiceLanguageAuto") },
              ]}
              className="w-44"
            />
          </Row>
        </div>
      </Group>
      {voiceDiagnostics && <VoiceDiagnosticsCard d={voiceDiagnostics} />}
    </>
  );
}
