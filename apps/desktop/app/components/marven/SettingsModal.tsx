"use client";

import { PUSH_TO_TALK_KEYS, parsePushToTalkKey, type PushToTalkKey } from "@/lib/voice/pushToTalk";
import { parseVoiceLanguage, type VoiceLanguage } from "@/lib/voice/language";
import { useState, useEffect, useMemo, useRef } from "react";
import dynamic from "next/dynamic";
import type { AgentSafetyProfile, CustomShortcut, MCPServer, PromptTemplate } from "@/types";
import { CheckIcon } from "./Icons";
import packageJson from "@/package.json";
import { MarvenLogo } from "./MarvenLogo";
import { useTheme } from "@/lib/theme";
import { getFormatOnSave, setFormatOnSave } from "@/lib/formatOnSave";
import { getSystemPrompt, setSystemPrompt } from "@/lib/systemPrompt";
import { useT } from "@/lib/i18n";
import { BackupSection } from "./BackupSection";
import { useOverlayGuard } from "@/lib/overlays";
import { getBrowserBridge } from "@/lib/inAppBrowser";
import { MemoryManager } from "./MemoryManager";
import { Dropdown } from "./Dropdown";
import {
  OPEN_SETTINGS_EVENT,
  clearPendingSettingsRequest,
  registerSettingsMount,
  takePendingSettingsRequest,
  type SettingsRequest,
  type SettingsRequestPage,
} from "@/lib/settingsNav";
import { getAgentBrowsing, getRequireWriteApproval, setAgentBrowsing, setRequireWriteApproval } from "@/lib/agentSettings";
import { getLocalSttPipeline, setLocalSttModel, isNativeSttModel, parseLocalSttModel, DEFAULT_LOCAL_STT_MODEL, type LocalSttModel, type LocalSttProgress } from "@/lib/localStt";
import { LocalSttModelPicker } from "./LocalSttModelPicker";
import { readStats as readInlineStats, resetStats as resetInlineStats } from "@/lib/completion/telemetry";
import { TerminalSettingsPage } from "@/app/components/marven/TerminalSettingsPage";
import { ProfileSettingsPage } from "@/app/components/marven/ProfileSettingsPage";
import { normalizeAgentSafetyProfile } from "@/lib/agent/safety";
import type { SttProviderId, TtsProviderId, ProviderId, VoiceDiagnostics } from "./settings/types";
import { VoiceDiagnosticsCard } from "./settings/VoiceDiagnosticsCard";
import { AiBackendsPage } from "./settings/AiBackendsPage";
import { ApiKeysPage, type AiProviderKeys } from "./settings/ApiKeysPage";
import { VoiceKeysPage } from "./settings/VoiceKeysPage";
import { ConnectorsPage } from "./settings/ConnectorsPage";
import { BrowserPage } from "./settings/BrowserPage";
import { ShortcutsPage } from "./settings/ShortcutsPage";
import { KeyboardPage } from "./settings/KeyboardPage";
import { TemplatesPage } from "./settings/TemplatesPage";
import { CommandsPage } from "./settings/CommandsPage";
import { AboutPage } from "./settings/AboutPage";

// Loaded on demand: it pulls in the Mini Me art (~530 KB of JSON) that nothing else in this window needs.
const MiniMeSettingsPage = dynamic(() => import("./minime/MiniMeSettingsPage").then((m) => m.MiniMeSettingsPage), { ssr: false });

type LocalModelId = LocalSttModel;


const TTS_PROVIDER_OPTIONS = [
  { id: "system", labelKey: "system", hintKey: "systemHint" },
  { id: "elevenlabs", labelKey: null, hintKey: "elevenLabsHint" },
] as const satisfies ReadonlyArray<{ id: TtsProviderId; labelKey: string | null; hintKey: string }>;

interface SettingsModalProps {
  shortcuts: CustomShortcut[];
  onSave: (shortcuts: CustomShortcut[]) => void;
  onClose: () => void;
  promptTemplates: PromptTemplate[];
  mcpServers: MCPServer[];
  onSaveTemplates: (templates: PromptTemplate[]) => void;
  onSaveMCPServers: (servers: MCPServer[]) => void;
  inline?: boolean;
  // Currently-open workspace root, if any. The codebase-indexing controls
  // (Reindex now / Clear index) require this to talk to /api/index/*.
  workspaceRoot?: string | null;
  voiceDiagnostics?: VoiceDiagnostics;
}

type SettingsPage = SettingsRequestPage;

// Nav groups; headings and item labels are translation keys (settings.nav.*,
// settings.pages.<id>.title).
const SECTIONS: Array<{
  heading: "workspace" | "integrations" | "customization" | "help";
  items: SettingsPage[];
}> = [
  { heading: "workspace", items: ["profile", "general", "memory"] },
  { heading: "integrations", items: ["ai-backends", "keys-ai", "keys-voice", "connectors", "browser"] },
  { heading: "customization", items: ["shortcuts", "keyboard", "terminal", "templates", "mini-me"] },
  { heading: "help", items: ["commands", "about"] },
];


export function SettingsModal({
  shortcuts,
  onSave,
  onClose,
  promptTemplates,
  mcpServers,
  onSaveTemplates,
  onSaveMCPServers,
  inline = false,
  workspaceRoot = null,
  voiceDiagnostics,
}: SettingsModalProps) {
  // The full-window overlay hides the in-app browser's native view while open.
  useOverlayGuard(!inline);
  const { theme, setTheme } = useTheme();
  // `tr`, not `t`: several loops in this file already use `t` as a variable.
  const { t: tr } = useT();
  const [activePage, setActivePage] = useState<SettingsPage>("general");
  // "Report a problem" panel on the About page.
  const [reportOpen, setReportOpen] = useState(false);
  // Workspace passed along with a "Manage memory" request, for when this
  // Settings view wasn't given one (chat mode).
  const [memoryWorkspace, setMemoryWorkspace] = useState<string | null>(null);

  // Jump to a page when asked from elsewhere (see lib/settingsNav.ts), both for
  // a request made just before this view mounted and while it's open.
  useEffect(() => {
    const unregister = registerSettingsMount();
    const apply = (req: SettingsRequest | null) => {
      if (!req) return;
      setActivePage(req.page);
      if (req.page === "about" && req.reportProblem) setReportOpen(true);
      if (req.page === "memory" && req.workspaceRoot) setMemoryWorkspace(req.workspaceRoot);
    };
    apply(takePendingSettingsRequest());
    const onRequest = (e: Event) => {
      clearPendingSettingsRequest();
      apply((e as CustomEvent<SettingsRequest>).detail ?? null);
    };
    window.addEventListener(OPEN_SETTINGS_EVENT, onRequest);
    return () => {
      unregister();
      window.removeEventListener(OPEN_SETTINGS_EVENT, onRequest);
    };
  }, []);
  const [formatOnSave, setFormatOnSaveState] = useState<boolean>(true);
  // System prompt: edited as a draft, saved explicitly (button or ⌘↵).
  const [systemPromptDraft, setSystemPromptDraft] = useState("");
  const browserBridge = useMemo(getBrowserBridge, []);
  const [browsingDataState, setBrowsingDataState] = useState<"idle" | "clearing" | "cleared">("idle");
  const [savedSystemPrompt, setSavedSystemPrompt] = useState("");
  const systemPromptDirty = systemPromptDraft !== savedSystemPrompt;
  function saveSystemPrompt() {
    setSystemPrompt(systemPromptDraft);
    setSavedSystemPrompt(systemPromptDraft);
  }
  const [requireWriteApproval, setRequireWriteApprovalState] = useState<boolean>(false);
  const [agentBrowsing, setAgentBrowsingState] = useState<boolean>(false);
  const [agentSafetyProfile, setAgentSafetyProfile] = useState<AgentSafetyProfile>("ask-before-write");
  const [agentAutoVerifyEnabled, setAgentAutoVerifyEnabled] = useState<boolean>(false);
  const [agentAutoVerifyCommands, setAgentAutoVerifyCommands] = useState<string>("");
  const [agentAutoFixEnabled, setAgentAutoFixEnabled] = useState<boolean>(true);
  const [agentModelFallbacks, setAgentModelFallbacks] = useState<string>("");
  const [liteAgentMode, setLiteAgentModeState] = useState<boolean>(false);
  const [codebaseIndexEnabled, setCodebaseIndexEnabled] = useState<boolean>(true);
  const [indexExcludePatterns, setIndexExcludePatterns] = useState<string>("");
  const [inlineCompletionsEnabled, setInlineCompletionsEnabled] = useState<boolean>(false);
  const [inlineCompletionProvider, setInlineCompletionProvider] = useState<string>("ollama");
  const [inlineCompletionModel, setInlineCompletionModel] = useState<string>("");
  const [inlineCompletionDebounceMs, setInlineCompletionDebounceMs] = useState<number>(350);
  const [inlineStatsTick, setInlineStatsTick] = useState(0);
  const [indexStatus, setIndexStatus] = useState<{
    running: boolean;
    stats: { fileCount: number; chunkCount: number; dbSizeBytes: number } | null;
  }>({ running: false, stats: null });
  useEffect(() => {
    setFormatOnSaveState(getFormatOnSave());
    setRequireWriteApprovalState(getRequireWriteApproval());
    setAgentBrowsingState(getAgentBrowsing());
    const prompt = getSystemPrompt();
    setSystemPromptDraft(prompt);
    setSavedSystemPrompt(prompt);
  }, []);
  const [items, setItems] = useState<CustomShortcut[]>(
    shortcuts.map((s) => ({ ...s }))
  );

  // API Keys state
  const [groqKey, setGroqKey] = useState("");
  const [elevenLabsKey, setElevenLabsKey] = useState("");
  const [nimKey, setNimKey] = useState("");
  const [openrouterKey, setOpenrouterKey] = useState("");
  const [openaiKey, setOpenaiKey] = useState("");
  const [anthropicKey, setAnthropicKey] = useState("");
  const [ollamaUrl, setOllamaUrl] = useState("http://localhost:11434");
  const [keysSaved, setKeysSaved] = useState(false);
  const [preferredBrowser, setPreferredBrowser] = useState<string>("default");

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
  const [version, setVersion] = useState<string | null>(null);
  const [updateStatus, setUpdateStatus] = useState<
    | "idle"
    | "checking"
    | "up-to-date"
    | "available"
    | "progress"
    | "ready"
    | "error"
  >("idle");
  const [updateInfo, setUpdateInfo] = useState<{
    version?: string;
    percent?: number;
    transferred?: number;
    total?: number;
    bytesPerSecond?: number;
    message?: string;
  } | null>(null);
  const electron =
    typeof window !== "undefined" ? (window as any).marvenElectron : null;

  useEffect(() => {
    if (!electron) return;
    electron.getSettings().then((s: any) => {
      if (s.groqApiKey) setGroqKey(s.groqApiKey);
      if (s.elevenLabsApiKey) setElevenLabsKey(s.elevenLabsApiKey);
      if (s.nimApiKey) setNimKey(s.nimApiKey);
      if (s.openrouterApiKey) setOpenrouterKey(s.openrouterApiKey);
      if (s.openaiApiKey) setOpenaiKey(s.openaiApiKey);
      if (s.anthropicApiKey) setAnthropicKey(s.anthropicApiKey);
      if (s.ollamaUrl) setOllamaUrl(s.ollamaUrl);
      if (s.preferredBrowser) setPreferredBrowser(s.preferredBrowser);
      if (s.voiceSttProvider === "groq") setSttProvider("groq");
      else setSttProvider("local");
      setTtsProvider(s.voiceTtsProvider === "elevenlabs" ? "elevenlabs" : "system");
      setElevenLabsVoiceId(s.elevenLabsVoiceId || "JBFqnCBsd6RMkjVDRZzb");
      setElevenLabsModel(s.elevenLabsModel || "eleven_flash_v2_5");
      setLocalModel(parseLocalSttModel(s.voiceLocalModel));
      setCustomWakeWord(s.customWakeWord ?? "");
      setPushToTalkKey(parsePushToTalkKey(s.pushToTalkKey));
      setVoiceLanguage(parseVoiceLanguage(s.voiceLanguage));
      if (s.enabledProviders) setEnabledProviders((prev) => ({ ...prev, ...(s.enabledProviders as Record<string, boolean>) }));
      if (s.lmStudioUrl) {
        setLmStudioUrl(s.lmStudioUrl);
        persistedLmStudioUrlRef.current = s.lmStudioUrl;
      }
      if (s.llamaServerUrl) {
        setLlamaServerUrl(s.llamaServerUrl);
        persistedLlamaServerUrlRef.current = s.llamaServerUrl;
      }
      if (typeof s.liteAgentMode === "boolean") {
        setLiteAgentModeState(s.liteAgentMode);
      }
      if (typeof s.agentAutoVerifyEnabled === "boolean") {
        setAgentAutoVerifyEnabled(s.agentAutoVerifyEnabled);
      }
      if (typeof s.agentAutoFixEnabled === "boolean") setAgentAutoFixEnabled(s.agentAutoFixEnabled);
      if (typeof s.agentAutoVerifyCommands === "string") {
        setAgentAutoVerifyCommands(s.agentAutoVerifyCommands);
      }
      if (Array.isArray(s.agentModelFallbacks)) {
        setAgentModelFallbacks(
          (s.agentModelFallbacks as unknown[]).filter((x): x is string => typeof x === "string").join("\n"),
        );
      }
      if (typeof s.agentSafetyProfile === "string") {
        setAgentSafetyProfile(normalizeAgentSafetyProfile(s.agentSafetyProfile));
      }
      if (typeof s.indexExcludePatterns === "string") {
        setIndexExcludePatterns(s.indexExcludePatterns);
        fetch("/api/index/set-options", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ excludePatterns: s.indexExcludePatterns.split(/\r?\n/).filter(Boolean) }),
        }).catch(() => {});
      }
      if (typeof s.codebaseIndexEnabled === "boolean") {
        setCodebaseIndexEnabled(s.codebaseIndexEnabled);
      }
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
    });
    electron.getVersion().then(setVersion);
    const unsub = electron.onUpdateStatus((data: any) => {
      setUpdateStatus(data.type);
      setUpdateInfo(data);
    });
    // Codebase indexing status — poll /api/index/status every 2s while the
    // modal is open. The indexer runs in the Next.js server (not Electron
    // main), so we just hit the route directly.
    let cancelled = false;
    const refreshIndex = async () => {
      try {
        const qs = workspaceRoot
          ? `?workspaceRoot=${encodeURIComponent(workspaceRoot)}`
          : "";
        const r = await fetch(`/api/index/status${qs}`);
        if (!r.ok) return;
        const s = await r.json();
        if (cancelled) return;
        setIndexStatus({ running: !!s.running, stats: s.stats ?? null });
      } catch {
        /* ignore */
      }
    };
    refreshIndex();
    const idxTimer = setInterval(refreshIndex, 2000);
    return () => {
      unsub?.();
      cancelled = true;
      clearInterval(idxTimer);
    };
  }, [workspaceRoot]);

  // Templates state
  const [templates, setTemplates] = useState<PromptTemplate[]>(
    promptTemplates.map((t) => ({ ...t }))
  );

  // Connectors (MCP) state
  const [mcpList, setMcpList] = useState<MCPServer[]>(
    mcpServers.map((s) => ({ ...s }))
  );

  // AI Backends state
  const [enabledProviders, setEnabledProviders] = useState<Record<ProviderId, boolean>>({
    groq: true, openai: true, ollama: true,
    anthropic: false, nim: false, openrouter: false,
    lmstudio: false, llamaserver: false, claudecode: false,
  });
  const [lmStudioUrl, setLmStudioUrl] = useState("http://localhost:1234");
  const [llamaServerUrl, setLlamaServerUrl] = useState("http://localhost:8080");
  const persistedLmStudioUrlRef = useRef("http://localhost:1234");
  const persistedLlamaServerUrlRef = useRef("http://localhost:8080");

  // The main process merges each save into the stored settings, so send only
  // the keys that changed. Reading the full settings first and writing them
  // back would let two quick saves overwrite each other.
  async function saveBackendSettings(patch: Record<string, unknown>) {
    if (!electron) return;
    await electron.saveSettings(patch);
  }

  async function handleSaveKeys() {
    if (!electron) return;
    // Send only these keys: the main process merges them into the stored
    // settings, so unrelated keys (voiceSttProvider, shortcuts…) are kept.
    await electron.saveSettings({
      groqApiKey: groqKey.trim(),
      elevenLabsApiKey: elevenLabsKey.trim(),
      nimApiKey: nimKey.trim(),
      openrouterApiKey: openrouterKey.trim(),
      openaiApiKey: openaiKey.trim(),
      anthropicApiKey: anthropicKey.trim(),
      ollamaUrl: ollamaUrl.trim(),
      preferredBrowser,
    });
    window.dispatchEvent(new CustomEvent("marven:settings-changed"));
    setKeysSaved(true);
    setTimeout(() => setKeysSaved(false), 2500);
  }

  const aiProviderKeySetters: Record<keyof AiProviderKeys, (value: string) => void> = {
    groqKey: setGroqKey,
    nimKey: setNimKey,
    openrouterKey: setOpenrouterKey,
    openaiKey: setOpenaiKey,
    anthropicKey: setAnthropicKey,
    ollamaUrl: setOllamaUrl,
  };

  async function handleSaveBrowser(choice: string) {
    setPreferredBrowser(choice);
    if (!electron) return;
    await electron.saveSettings({ preferredBrowser: choice });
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

  async function handleCheckUpdates() {
    if (!electron) return;
    setUpdateStatus("checking");
    setUpdateInfo(null);
    await electron.checkForUpdates();
  }

  function saveItems(next: CustomShortcut[]) {
    setItems(next);
    onSave(next);
  }

  function saveTemplates(next: PromptTemplate[]) {
    setTemplates(next);
    onSaveTemplates(next);
  }

  function saveMcpList(next: MCPServer[]) {
    setMcpList(next);
    onSaveMCPServers(next);
  }

  // ─── Page content renderer ───────────────────────────────────────────────

  function renderPageContent() {

    return (
      <div className="flex-1 min-h-0 overflow-y-auto p-6">
        <div className="mb-6">
          <h2 className="text-[18px] font-semibold text-[var(--m-text)]">
            {tr(`settings.pages.${activePage}.title`)}
          </h2>
          <p className="mt-1 text-[12px] text-[var(--m-text-muted)]">{tr(`settings.pages.${activePage}.description`)}</p>
        </div>

        {/* ── General ── */}
        {activePage === "general" && (
          <div className="space-y-5">
            <div className="rounded-xl border border-[var(--m-border-subtle)] bg-[var(--m-surface)] px-5 py-4">
              <div className="flex items-center gap-4">
                <MarvenLogo size={44} />
                <div>
                  <div className="flex items-baseline gap-2">
                    <span className="text-[16px] font-semibold text-[var(--m-text)]">
                      Marven
                    </span>
                    <span className="rounded-sm border border-[var(--m-accent)]/30 bg-[var(--m-accent)]/10 px-2 py-0.5 font-mono text-[10px] text-[var(--m-accent)]">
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
            <div>
              <h3 className="mb-1 text-[13px] font-medium text-[var(--m-text)]">{tr("settings.general.systemPrompt")}</h3>
              <p className="mb-3 text-[11px] text-[var(--m-text-faint)]">
                {tr("settings.general.systemPromptHint")}
              </p>
              <textarea
                rows={4}
                value={systemPromptDraft}
                onChange={(e) => setSystemPromptDraft(e.target.value)}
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
                <span className="text-[10px] text-[var(--m-text-faint)]">{tr("settings.general.saveShortcut")}</span>
                <button
                  type="button"
                  onClick={saveSystemPrompt}
                  disabled={!systemPromptDirty}
                  className={`rounded-md px-3 py-1 text-[11px] transition-colors ${
                    systemPromptDirty
                      ? "bg-[var(--m-accent)] text-[var(--m-bg)] hover:opacity-90"
                      : "border border-[var(--m-border-subtle)] text-[var(--m-text-faint)]"
                  }`}
                >
                  {systemPromptDirty ? tr("settings.save") : tr("settings.saved")}
                </button>
              </div>
            </div>

            {/* In-app browser data */}
            {browserBridge && (
              <div>
                <h3 className="mb-1 text-[13px] font-medium text-[var(--m-text)]">{tr("settings.general.browsingData")}</h3>
                <p className="mb-3 text-[11px] text-[var(--m-text-faint)]">{tr("settings.general.browsingDataHint")}</p>
                <button
                  type="button"
                  disabled={browsingDataState === "clearing"}
                  onClick={async () => {
                    setBrowsingDataState("clearing");
                    try {
                      const ok = await browserBridge.clearBrowsingData();
                      setBrowsingDataState(ok ? "cleared" : "idle");
                    } catch {
                      setBrowsingDataState("idle");
                    }
                  }}
                  className="rounded-md border border-[var(--m-border)] px-3 py-1 text-[11px] text-[var(--m-text)] transition-colors hover:bg-[var(--m-surface-2)] disabled:opacity-50"
                >
                  {browsingDataState === "cleared" ? tr("settings.general.browsingDataCleared") : tr("settings.general.clearBrowsingData")}
                </button>
              </div>
            )}

            {/* Theme selector — visual preview tiles */}
            <div>
              <h3 className="mb-1 text-[13px] font-medium text-[var(--m-text)]">{tr("settings.general.appearance")}</h3>
              <p className="mb-3 text-[11px] text-[var(--m-text-faint)]">{tr("settings.general.appearanceHint")}</p>
              <div className="grid grid-cols-2 gap-3">
                {([
                  {
                    id: "dark" as const,
                    label: "Dark",
                    bg: "#1a1a1a",
                    surface: "#1e1e1e",
                    surface2: "#252525",
                    border: "#333",
                    text: "#d4d4d4",
                    muted: "#888",
                    accent: "#d19a66",
                  },
                  {
                    id: "light" as const,
                    label: "Light",
                    bg: "#fafafa",
                    surface: "#ffffff",
                    surface2: "#f0f0f0",
                    border: "#d4d4d4",
                    text: "#1f1f1f",
                    muted: "#6b6b6b",
                    accent: "#b87a3f",
                  },
                  {
                    id: "midnight" as const,
                    label: "Midnight",
                    bg: "#282c34",
                    surface: "#21252b",
                    surface2: "#2c313a",
                    border: "#3e4451",
                    text: "#abb2bf",
                    muted: "#636d83",
                    accent: "#61afef",
                  },
                  {
                    id: "aurora" as const,
                    label: "Aurora",
                    bg: "#1a1229",
                    surface: "#1f1735",
                    surface2: "#271e40",
                    border: "#3d2f5e",
                    text: "#f0e6d3",
                    muted: "#b994e0",
                    accent: "#f97ef8",
                  },
                ]).map((t) => {
                  const active = theme === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setTheme(t.id)}
                      aria-pressed={active}
                      className={`group relative overflow-hidden rounded-lg border-2 transition-all ${
                        active
                          ? "border-[var(--m-accent)]"
                          : "border-[var(--m-border)] hover:border-[var(--m-text-faint)]"
                      }`}
                    >
                      {/* Mini app mockup */}
                      <div
                        className="flex h-[56px] w-full overflow-hidden"
                        style={{ background: t.bg }}
                      >
                        {/* Left sidebar */}
                        <div
                          className="flex w-1/4 flex-col gap-0.5 p-1"
                          style={{ background: t.surface, borderRight: `1px solid ${t.border}` }}
                        >
                          <div className="h-[2px] w-3/4 rounded-sm" style={{ background: t.text, opacity: 0.7 }} />
                          <div className="h-[2px] w-1/2 rounded-sm" style={{ background: t.muted, opacity: 0.6 }} />
                          <div className="h-[2px] w-2/3 rounded-sm" style={{ background: t.muted, opacity: 0.6 }} />
                        </div>
                        {/* Editor */}
                        <div className="flex flex-1 flex-col gap-0.5 p-1">
                          <div className="flex gap-0.5">
                            <div className="h-1 w-3 rounded-sm" style={{ background: t.surface2 }} />
                            <div className="h-1 w-1 rounded-sm" style={{ background: t.accent }} />
                          </div>
                          <div className="mt-0.5 space-y-[1px]">
                            <div className="h-[1px] w-4/5" style={{ background: t.text, opacity: 0.7 }} />
                            <div className="h-[1px] w-3/5" style={{ background: t.muted, opacity: 0.6 }} />
                            <div className="h-[1px] w-2/3" style={{ background: t.text, opacity: 0.7 }} />
                          </div>
                        </div>
                        {/* Right panel */}
                        <div
                          className="w-1/4 p-1"
                          style={{ background: t.surface, borderLeft: `1px solid ${t.border}` }}
                        >
                          <div className="h-[2px] w-full rounded-sm" style={{ background: t.muted, opacity: 0.5 }} />
                        </div>
                      </div>
                      {/* Label bar */}
                      <div
                        className={`flex items-center justify-between border-t px-2.5 py-1 ${
                          active
                            ? "border-[var(--m-accent)]/30 bg-[var(--m-accent)]/10"
                            : "border-[var(--m-border-subtle)] bg-[var(--m-surface)]"
                        }`}
                      >
                        <span className={`text-[11px] font-medium ${active ? "text-[var(--m-accent)]" : "text-[var(--m-text)]"}`}>
                          {tr(`settings.general.theme_${t.id}`)}
                        </span>
                        {active && (
                          <svg className="h-2.5 w-2.5 text-[var(--m-accent)]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                          </svg>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <h3 className="mb-1 text-[13px] font-medium text-[var(--m-text)]">{tr("settings.general.speechOutput")}</h3>
              <p className="mb-3 text-[11px] text-[var(--m-text-faint)]">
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
                      <span className="text-[10px] text-[var(--m-text-faint)]">{tr(`settings.tts.${opt.hintKey}`)}</span>
                    </button>
                  );
                })}
              </div>
              {ttsProvider === "elevenlabs" && (
                <div className="mt-3 space-y-2 rounded-lg border border-[var(--m-border-subtle)] bg-[var(--m-surface)] p-3">
                  <div>
                    <label className="mb-1 block text-[10px] uppercase tracking-wider text-[var(--m-text-faint)]">
                      {tr("settings.general.voiceId")}
                    </label>
                    <input
                      type="text"
                      value={elevenLabsVoiceId}
                      onChange={(e) => setElevenLabsVoiceId(e.target.value)}
                      placeholder="JBFqnCBsd6RMkjVDRZzb"
                      disabled={!electron}
                      className="w-full rounded-md border border-[var(--m-border)] bg-[var(--m-bg)] px-2 py-1 text-[11px] text-[var(--m-text)] placeholder-[var(--m-text-faint)] outline-none focus:border-[var(--m-text-faint)]"
                    />
                  </div>
                  <div className="flex items-end gap-2">
                    <div className="min-w-0 flex-1">
                      <label className="mb-1 block text-[10px] uppercase tracking-wider text-[var(--m-text-faint)]">
                        {tr("settings.general.model")}
                      </label>
                      <input
                        type="text"
                        value={elevenLabsModel}
                        onChange={(e) => setElevenLabsModel(e.target.value)}
                        placeholder="eleven_flash_v2_5"
                        disabled={!electron}
                        className="w-full rounded-md border border-[var(--m-border)] bg-[var(--m-bg)] px-2 py-1 text-[11px] text-[var(--m-text)] placeholder-[var(--m-text-faint)] outline-none focus:border-[var(--m-text-faint)]"
                      />
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleSaveElevenLabsVoice}
                        disabled={!electron}
                        className="rounded-md border border-[var(--m-accent)]/30 bg-[var(--m-accent)]/10 px-2.5 py-1 text-[10px] text-[var(--m-accent)] transition-colors hover:bg-[var(--m-accent)]/15 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        {tr("settings.general.saveVoice")}
                      </button>
                      <button
                        type="button"
                        onClick={handleTestVoice}
                        disabled={!electron}
                        className="rounded-md border border-[var(--m-border)] bg-[var(--m-surface-2)] px-2.5 py-1 text-[10px] text-[var(--m-text-muted)] transition-colors hover:border-[var(--m-text-faint)] hover:text-[var(--m-text)] disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        {tr("settings.general.test")}
                      </button>
                    </div>
                  </div>
                  <p className="text-[10px] text-[var(--m-text-muted)]">
                    {tr("settings.general.elevenLabsHint")}
                  </p>
                  {voiceTestStatus && (
                    <p className="text-[10px] text-[var(--m-accent)]">{voiceTestStatus}</p>
                  )}
                </div>
              )}
            </div>

            {/* Voice recognition — picks where "Hey Marven" audio is
                transcribed. Local uses Whisper-tiny.en in-browser via
                transformers.js (no key required, model downloads once). */}
            <div>
              <h3 className="mb-1 text-[13px] font-medium text-[var(--m-text)]">{tr("settings.general.voiceRecognition")}</h3>
              <p className="mb-3 text-[11px] text-[var(--m-text-faint)]">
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
                      <span className="text-[10px] text-[var(--m-text-faint)]">{opt.hint}</span>
                    </button>
                  );
                })}
              </div>
              {sttProvider === "local" && (
                <>
                  <LocalSttModelPicker value={localModel} onChange={handleLocalModelChange} />
                  {!isNativeSttModel(localModel) && (
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <p className="text-[10px] text-[var(--m-text-muted)]">
                      {modelStatus ?? tr("settings.general.modelDownloads")}
                    </p>
                    <button
                      type="button"
                      onClick={handlePreloadModel}
                      disabled={modelLoading}
                      className="shrink-0 rounded-md border border-[var(--m-accent)]/30 bg-[var(--m-accent)]/10 px-2.5 py-1 text-[10px] text-[var(--m-accent)] transition-colors hover:bg-[var(--m-accent)]/15 disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      {modelLoading ? tr("settings.general.loading") : tr("settings.general.preloadModel")}
                    </button>
                  </div>
                  )}
                </>
              )}
              {sttProvider === "groq" && (
                <p className="mt-2 text-[10px] text-[var(--m-text-muted)]">
                  {tr("settings.general.groqSttHint")}
                </p>
              )}
              <div className="mt-4 flex items-center justify-between py-2">
                <div>
                  <p className="text-[12px] text-[var(--m-text)]">{tr("settings.general.customWakeWord")}</p>
                  <p className="text-[11px] text-[var(--m-text-faint)]">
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
                    className="w-36 rounded-md border border-[var(--m-border)] bg-[var(--m-bg)] px-2 py-1 text-[11px] text-[var(--m-text)] placeholder-[var(--m-text-faint)] outline-none focus:border-[var(--m-text-faint)]"
                  />
                  <button
                    type="button"
                    onClick={handleSaveCustomWakeWord}
                    className={`shrink-0 rounded-md px-2 py-1 text-[10px] font-medium transition-all ${
                      customWakeWordSaved
                        ? "bg-green-600/20 text-green-400"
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
                  <p className="text-[11px] text-[var(--m-text-faint)]">{tr("settings.general.pushToTalkHint")}</p>
                </div>
                <select
                  value={pushToTalkKey}
                  onChange={(e) => void handlePushToTalkKeyChange(parsePushToTalkKey(e.target.value))}
                  className="ms-4 rounded-md border border-[var(--m-border)] bg-[var(--m-bg)] px-2 py-1 text-[11px] text-[var(--m-text)] outline-none focus:border-[var(--m-text-faint)]"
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
                  <p className="text-[11px] text-[var(--m-text-faint)]">{tr("settings.general.voiceLanguageHint")}</p>
                </div>
                <select
                  value={voiceLanguage}
                  onChange={(e) => void handleVoiceLanguageChange(parseVoiceLanguage(e.target.value))}
                  className="ms-4 rounded-md border border-[var(--m-border)] bg-[var(--m-bg)] px-2 py-1 text-[11px] text-[var(--m-text)] outline-none focus:border-[var(--m-text-faint)]"
                >
                  <option value="en">{tr("settings.general.voiceLanguageEn")}</option>
                  <option value="ar">{tr("settings.general.voiceLanguageAr")}</option>
                  <option value="auto">{tr("settings.general.voiceLanguageAuto")}</option>
                </select>
              </div>
              {voiceDiagnostics && <VoiceDiagnosticsCard d={voiceDiagnostics} />}
            </div>

            {/* Format on save toggle */}
            <div className="rounded-lg border border-[var(--m-border-subtle)] bg-[var(--m-surface)] p-4">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <h3 className="text-[13px] font-medium text-[var(--m-text)]">{tr("settings.general.formatOnSave")}</h3>
                  <p className="mt-0.5 text-[11px] text-[var(--m-text-faint)]">
                    {tr("settings.general.formatOnSaveHint")}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={formatOnSave}
                  onClick={() => {
                    const next = !formatOnSave;
                    setFormatOnSaveState(next);
                    setFormatOnSave(next);
                  }}
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                    formatOnSave ? "bg-[#d19a66]" : "bg-[var(--m-border)]"
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                      formatOnSave ? "translate-x-5 rtl:-translate-x-5" : "translate-x-1 rtl:-translate-x-1"
                    }`}
                  />
                </button>
              </div>
            </div>

            {/* Require write approval toggle */}
            <div className="rounded-lg border border-[var(--m-border-subtle)] bg-[var(--m-surface)] p-4">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <h3 className="text-[13px] font-medium text-[var(--m-text)]">{tr("settings.general.requireApproval")}</h3>
                  <p className="mt-0.5 text-[11px] text-[var(--m-text-faint)]">
                    {tr("settings.general.requireApprovalHint")}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={requireWriteApproval}
                  onClick={() => {
                    const next = !requireWriteApproval;
                    setRequireWriteApprovalState(next);
                    setRequireWriteApproval(next);
                  }}
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                    requireWriteApproval ? "bg-[#d19a66]" : "bg-[var(--m-border)]"
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                      requireWriteApproval ? "translate-x-5 rtl:-translate-x-5" : "translate-x-1 rtl:-translate-x-1"
                    }`}
                  />
                </button>
              </div>
            </div>

            {/* Let the agent use the browser toggle (desktop app only) */}
            {browserBridge && (
              <div className="rounded-lg border border-[var(--m-border-subtle)] bg-[var(--m-surface)] p-4">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <h3 id="agent-browsing-label" className="text-[13px] font-medium text-[var(--m-text)]">{tr("settings.general.agentBrowsing")}</h3>
                    <p className="mt-0.5 text-[11px] text-[var(--m-text-faint)]">
                      {tr("settings.general.agentBrowsingHint")}
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-labelledby="agent-browsing-label"
                    aria-checked={agentBrowsing}
                    onClick={() => {
                      const next = !agentBrowsing;
                      setAgentBrowsingState(next);
                      setAgentBrowsing(next);
                    }}
                    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                      agentBrowsing ? "bg-[var(--m-accent)]" : "bg-[var(--m-border)]"
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                        agentBrowsing ? "translate-x-5 rtl:-translate-x-5" : "translate-x-1 rtl:-translate-x-1"
                      }`}
                    />
                  </button>
                </div>
              </div>
            )}

            <div className="rounded-lg border border-[var(--m-border-subtle)] bg-[var(--m-surface)] p-4">
              <label id="agent-safety-profile-label" className="block text-[13px] font-medium text-[var(--m-text)]" htmlFor="agent-safety-profile">
                {tr("settings.general.safetyProfile")}
              </label>
              <p className="mt-0.5 text-[11px] text-[var(--m-text-faint)]">
                {tr("settings.general.safetyProfileHint")}
              </p>
              <Dropdown<AgentSafetyProfile>
                id="agent-safety-profile"
                aria-labelledby="agent-safety-profile-label"
                value={agentSafetyProfile}
                onChange={async (next) => {
                  setAgentSafetyProfile(next);
                  await saveBackendSettings({ agentSafetyProfile: next });
                  window.dispatchEvent(new CustomEvent("marven:settings-changed"));
                }}
                options={[
                  { value: "read-only", label: tr("settings.general.safetyReadOnly") },
                  { value: "ask-before-write", label: tr("settings.general.safetyAskBeforeWrite") },
                  { value: "trusted", label: tr("settings.general.safetyTrusted") },
                ]}
                className="mt-3 w-full"
              />
            </div>

            <div className="rounded-lg border border-[var(--m-border-subtle)] bg-[var(--m-surface)] p-4">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <h3 className="text-[13px] font-medium text-[var(--m-text)]">{tr("settings.general.autoVerify")}</h3>
                  <p className="mt-0.5 text-[11px] text-[var(--m-text-faint)]">
                    {tr("settings.general.autoVerifyHint")}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={agentAutoVerifyEnabled}
                  onClick={async () => {
                    const next = !agentAutoVerifyEnabled;
                    setAgentAutoVerifyEnabled(next);
                    await saveBackendSettings({ agentAutoVerifyEnabled: next });
                    window.dispatchEvent(new CustomEvent("marven:settings-changed"));
                  }}
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                    agentAutoVerifyEnabled ? "bg-[#d19a66]" : "bg-[var(--m-border)]"
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                      agentAutoVerifyEnabled ? "translate-x-5 rtl:-translate-x-5" : "translate-x-1 rtl:-translate-x-1"
                    }`}
                  />
                </button>
              </div>
              <div className="mt-3">
                <label className="mb-1 block text-[11px] text-[var(--m-text-muted)]">
                  {tr("settings.general.verifyCommands")}
                </label>
                <textarea
                  value={agentAutoVerifyCommands}
                  onChange={(e) => setAgentAutoVerifyCommands(e.target.value)}
                  onBlur={async () => {
                    await saveBackendSettings({ agentAutoVerifyCommands });
                    window.dispatchEvent(new CustomEvent("marven:settings-changed"));
                  }}
                  rows={3}
                  placeholder={tr("settings.general.verifyPlaceholder")}
                  className="w-full resize-none rounded-md border border-[var(--m-border)] bg-[var(--m-surface-2)] px-3 py-2 font-mono text-[11px] text-[var(--m-text)] outline-none placeholder:text-[var(--m-text-faint)] focus:border-[var(--m-accent)]/60"
                />
                <p className="mt-1 text-[10px] text-[var(--m-text-faint)]">
                  {tr("settings.general.verifyHint")}
                </p>
              </div>
              {/* Test-and-fix: only meaningful while auto-verify is on */}
              <div className={`mt-3 flex items-start justify-between gap-4 ${agentAutoVerifyEnabled ? "" : "opacity-50"}`}>
                <div className="min-w-0">
                  <h4 className="text-[12px] font-medium text-[var(--m-text)]">{tr("settings.general.autoFix")}</h4>
                  <p className="mt-0.5 text-[11px] text-[var(--m-text-faint)]">{tr("settings.general.autoFixHint")}</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={agentAutoFixEnabled}
                  aria-label={tr("settings.general.autoFix")}
                  disabled={!agentAutoVerifyEnabled}
                  onClick={async () => {
                    const next = !agentAutoFixEnabled;
                    setAgentAutoFixEnabled(next);
                    await saveBackendSettings({ agentAutoFixEnabled: next });
                    window.dispatchEvent(new CustomEvent("marven:settings-changed"));
                  }}
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                    agentAutoFixEnabled ? "bg-[#d19a66]" : "bg-[var(--m-border)]"
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                      agentAutoFixEnabled ? "translate-x-5 rtl:-translate-x-5" : "translate-x-1 rtl:-translate-x-1"
                    }`}
                  />
                </button>
              </div>
            </div>

            {/* Agent section */}
            <h3 className="text-[13px] font-medium text-[var(--m-text)]">{tr("settings.general.agent")}</h3>

            {/* Model fallback chain */}
            <div className="rounded-lg border border-[var(--m-border-subtle)] bg-[var(--m-surface)] p-4">
              <h3 className="text-[13px] font-medium text-[var(--m-text)]">{tr("settings.general.failover")}</h3>
              <p className="mt-0.5 text-[11px] text-[var(--m-text-faint)]">
                {tr("settings.general.failoverHint")}
              </p>
              <div className="mt-3">
                <textarea
                  value={agentModelFallbacks}
                  onChange={(e) => setAgentModelFallbacks(e.target.value)}
                  onBlur={async () => {
                    const lines = agentModelFallbacks
                      .split(/\r?\n/)
                      .map((l) => l.trim())
                      .filter(Boolean);
                    await saveBackendSettings({ agentModelFallbacks: lines });
                    window.dispatchEvent(new CustomEvent("marven:settings-changed"));
                  }}
                  rows={3}
                  placeholder={tr("settings.general.failoverPlaceholder")}
                  className="w-full resize-none rounded-md border border-[var(--m-border)] bg-[var(--m-surface-2)] px-3 py-2 font-mono text-[11px] text-[var(--m-text)] outline-none placeholder:text-[var(--m-text-faint)] focus:border-[var(--m-accent)]/60"
                />
                <p className="mt-1 text-[10px] text-[var(--m-text-faint)]">
                  {tr("settings.general.failoverProviders")}
                </p>
              </div>
            </div>

            {/* Lite agent mode toggle */}
            <div className="rounded-lg border border-[var(--m-border-subtle)] bg-[var(--m-surface)] p-4">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <h3 className="text-[13px] font-medium text-[var(--m-text)]">{tr("settings.general.liteMode")}</h3>
                  <p className="mt-0.5 text-[11px] text-[var(--m-text-faint)]">
                    {tr("settings.general.liteModeHint")}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={liteAgentMode}
                  onClick={async () => {
                    const next = !liteAgentMode;
                    setLiteAgentModeState(next);
                    await saveBackendSettings({ liteAgentMode: next });
                    window.dispatchEvent(new CustomEvent("marven:settings-changed"));
                  }}
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                    liteAgentMode ? "bg-[#d19a66]" : "bg-[var(--m-border)]"
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                      liteAgentMode ? "translate-x-5 rtl:-translate-x-5" : "translate-x-1 rtl:-translate-x-1"
                    }`}
                  />
                </button>
              </div>
            </div>

            {/* Codebase Indexing */}
            <div
              className="rounded-lg border border-[var(--m-border-subtle)] bg-[var(--m-surface)] p-4"
              data-testid="setting-codebase-indexing"
            >
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <h3 className="text-[13px] font-medium text-[var(--m-text)]">
                    {tr("settings.general.indexing")}
                  </h3>
                  <p className="mt-0.5 text-[11px] text-[var(--m-text-faint)]">
                    {tr("settings.general.indexingHint")}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={codebaseIndexEnabled}
                  onClick={async () => {
                    const next = !codebaseIndexEnabled;
                    setCodebaseIndexEnabled(next);
                    if (electron) {
                      await electron.saveSettings({
                        codebaseIndexEnabled: next,
                      });
                      // Mirror the toggle into the server-side indexer state.
                      try {
                        await fetch("/api/index/set-enabled", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ enabled: next }),
                        });
                      } catch {
                        /* non-fatal — the route will catch up next request */
                      }
                      window.dispatchEvent(
                        new CustomEvent("marven:settings-changed"),
                      );
                    }
                  }}
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                    codebaseIndexEnabled ? "bg-[#d19a66]" : "bg-[var(--m-border)]"
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                      codebaseIndexEnabled ? "translate-x-5 rtl:-translate-x-5" : "translate-x-1 rtl:-translate-x-1"
                    }`}
                  />
                </button>
              </div>
              <div className="mt-3 text-[11px] text-[var(--m-text-faint)]">
                {tr("settings.general.indexStatus")}{" "}
                {indexStatus.running
                  ? tr("settings.general.indexRunning")
                  : indexStatus.stats
                    ? tr("settings.general.indexReady")
                    : tr("settings.general.indexIdle")}
                {indexStatus.stats && (
                  <>
                    {" · "}
                    {tr("settings.general.indexStats", {
                      files: indexStatus.stats.fileCount,
                      chunks: indexStatus.stats.chunkCount,
                      mb: (indexStatus.stats.dbSizeBytes / 1_000_000).toFixed(1),
                    })}
                  </>
                )}
              </div>
              <div className="mt-3">
                <label className="mb-1 block text-[11px] text-[var(--m-text-muted)]" htmlFor="index-exclude-patterns">
                  {tr("settings.general.exclusions")}
                </label>
                <textarea
                  id="index-exclude-patterns"
                  value={indexExcludePatterns}
                  onChange={(e) => setIndexExcludePatterns(e.target.value)}
                  onBlur={async () => {
                    const patterns = indexExcludePatterns.split(/\r?\n/).map((p) => p.trim()).filter(Boolean);
                    await saveBackendSettings({ indexExcludePatterns: patterns.join("\n") });
                    await fetch("/api/index/set-options", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ excludePatterns: patterns }),
                    }).catch(() => {});
                  }}
                  rows={3}
                  placeholder={"coverage/\n*.generated.*\nlocal-notes/"}
                  className="w-full resize-none rounded-md border border-[var(--m-border)] bg-[var(--m-surface-2)] px-3 py-2 font-mono text-[11px] text-[var(--m-text)] outline-none placeholder:text-[var(--m-text-faint)] focus:border-[var(--m-accent)]/60"
                />
                <p className="mt-1 text-[10px] text-[var(--m-text-faint)]">{tr("settings.general.exclusionsHint")}</p>
              </div>
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  className="rounded border border-[var(--m-border-subtle)] px-2 py-1 text-[11px] text-[var(--m-text)] hover:bg-[var(--m-surface-raised)] disabled:opacity-50"
                  disabled={!workspaceRoot}
                  onClick={() => {
                    if (!workspaceRoot) return;
                    fetch("/api/index/run-full", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ workspaceRoot, stream: false }),
                    }).catch(() => {});
                  }}
                >
                  {tr("settings.general.reindex")}
                </button>
                <button
                  type="button"
                  className="rounded border border-[var(--m-border-subtle)] px-2 py-1 text-[11px] text-[var(--m-text)] hover:bg-[var(--m-surface-raised)] disabled:opacity-50"
                  disabled={!workspaceRoot}
                  onClick={async () => {
                    if (!workspaceRoot) return;
                    await fetch("/api/index/clear", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ workspaceRoot }),
                    });
                    const r = await fetch(
                      `/api/index/status?workspaceRoot=${encodeURIComponent(workspaceRoot)}`,
                    );
                    const s = r.ok ? await r.json() : null;
                    setIndexStatus({
                      running: !!s?.running,
                      stats: s?.stats ?? null,
                    });
                  }}
                >
                  {tr("settings.general.clearIndex")}
                </button>
              </div>
            </div>

            {/* Inline Completions */}
            <div
              className="rounded-lg border border-[var(--m-border-subtle)] bg-[var(--m-surface)] p-4"
              data-testid="setting-inline-completions"
            >
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <h3 className="text-[13px] font-medium text-[var(--m-text)]">
                    {tr("settings.general.inlineCompletions")}
                  </h3>
                  <p className="mt-0.5 text-[11px] text-[var(--m-text-faint)]">
                    {tr("settings.general.inlineCompletionsHint")}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={inlineCompletionsEnabled}
                  onClick={async () => {
                    const next = !inlineCompletionsEnabled;
                    setInlineCompletionsEnabled(next);
                    await saveBackendSettings({ inlineCompletionsEnabled: next });
                    window.dispatchEvent(new CustomEvent("marven:settings-changed"));
                  }}
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                    inlineCompletionsEnabled ? "bg-[#d19a66]" : "bg-[var(--m-border)]"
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
                      className="block text-[11px] text-[var(--m-text-faint)]"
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
                    <label className="block text-[11px] text-[var(--m-text-faint)]">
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
                    <p className="mt-1 text-[10px] text-[var(--m-text-faint)]">
                      {tr("settings.general.modelTip")}
                    </p>
                  </div>

                  <div>
                    <label className="block text-[11px] text-[var(--m-text-faint)]">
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
                          <div className="text-[11px] text-[var(--m-text-faint)]">
                            {tr("settings.general.inlineStats", { accepts: s.accepts, dismisses: s.dismisses, rate: Math.round(s.rate * 100) })}
                          </div>
                          <button
                            type="button"
                            className="rounded border border-[var(--m-border-subtle)] px-2 py-1 text-[10px] text-[var(--m-text)] hover:bg-[var(--m-surface)]"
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

            <BackupSection appVersion={packageJson.version} />
          </div>
        )}

        {/* ── AI Backends ── */}
        {activePage === "ai-backends" && (
          <AiBackendsPage
            enabledProviders={enabledProviders}
            setEnabledProviders={setEnabledProviders}
            lmStudioUrl={lmStudioUrl}
            setLmStudioUrl={setLmStudioUrl}
            llamaServerUrl={llamaServerUrl}
            setLlamaServerUrl={setLlamaServerUrl}
            persistedLmStudioUrlRef={persistedLmStudioUrlRef}
            persistedLlamaServerUrlRef={persistedLlamaServerUrlRef}
            saveBackendSettings={saveBackendSettings}
          />
        )}

        {/* ── Model APIs (credentials) ── */}
        {activePage === "keys-ai" && (
          <ApiKeysPage
            hasElectron={!!electron}
            keys={{ groqKey, nimKey, openrouterKey, openaiKey, anthropicKey, ollamaUrl }}
            setKey={(key, value) => aiProviderKeySetters[key](value)}
            keysSaved={keysSaved}
            onSave={handleSaveKeys}
          />
        )}

        {/* ── Speech APIs (credentials) ── */}
        {activePage === "keys-voice" && (
          <VoiceKeysPage
            hasElectron={!!electron}
            elevenLabsKey={elevenLabsKey}
            setElevenLabsKey={setElevenLabsKey}
            keysSaved={keysSaved}
            onSave={handleSaveKeys}
          />
        )}

        {/* ── Connectors (MCP) ── */}
        {activePage === "connectors" && <ConnectorsPage mcpList={mcpList} onMcpListChange={saveMcpList} />}

        {/* ── Browser ── */}
        {activePage === "browser" && (
          <BrowserPage preferredBrowser={preferredBrowser} onSelectBrowser={handleSaveBrowser} />
        )}

        {/* ── Shortcuts ── */}
        {activePage === "shortcuts" && <ShortcutsPage items={items} onItemsChange={saveItems} />}

        {/* ── Profile ── */}
        {activePage === "profile" && <ProfileSettingsPage />}

        {/* ── Terminal ── */}
        {activePage === "terminal" && <TerminalSettingsPage />}

        {/* ── Mini Me (desktop app only) ── */}
        {activePage === "mini-me" && electron && <MiniMeSettingsPage electron={electron} />}

        {/* ── Keyboard ── */}
        {activePage === "keyboard" && <KeyboardPage />}

        {/* ── Templates ── */}
        {activePage === "templates" && <TemplatesPage templates={templates} onTemplatesChange={saveTemplates} />}

        {/* ── Commands ── */}
        {activePage === "commands" && <CommandsPage />}

        {/* ── About ── */}
        {activePage === "memory" && (
          <MemoryManager workspaceRoot={workspaceRoot ?? memoryWorkspace} />
        )}

        {activePage === "about" && (
          <AboutPage
            hasElectron={!!electron}
            workspaceRoot={workspaceRoot}
            updateStatus={updateStatus}
            updateInfo={updateInfo}
            onCheckUpdates={handleCheckUpdates}
            onInstallUpdate={() => electron?.installUpdate()}
            reportOpen={reportOpen}
            setReportOpen={setReportOpen}
          />
        )}
      </div>
    );
  }

  // ─── Sidebar ─────────────────────────────────────────────────────────────

  // Mini Me only exists in the desktop app.
  function isPageAvailable(page: SettingsPage) {
    return page !== "mini-me" || !!electron;
  }

  function renderSidebar() {
    return (
      <aside className="flex w-[220px] shrink-0 flex-col overflow-y-auto border-e border-[var(--m-border-subtle)] bg-[var(--m-surface)] py-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {SECTIONS.map((section) => ({ ...section, items: section.items.filter(isPageAvailable) })).map((section) => (
          <div key={section.heading} className="mb-3 last:mb-0">
            <p className="px-4 pb-1.5 pt-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-[var(--m-accent)]/85">
              {tr(`settings.nav.${section.heading}`)}
            </p>
            {section.items.map((item) => {
              const isActive = activePage === item;
              return (
                <button
                  key={item}
                  type="button"
                  onClick={() => setActivePage(item)}
                  className={`relative w-full px-4 py-1.5 text-start text-[13px] transition-colors ${
                    isActive
                      ? "bg-[var(--m-surface-2)] text-[var(--m-text)]"
                      : "text-[var(--m-text-muted)] hover:bg-[var(--m-surface)] hover:text-[var(--m-text)]"
                  }`}
                >
                  {tr(`settings.pages.${item}.title`)}
                </button>
              );
            })}
          </div>
        ))}
      </aside>
    );
  }

  // ─── Inner layout (shared between both modes) ─────────────────────────────

  const innerLayout = (
    <div className="flex min-h-0 flex-1 overflow-hidden">
      {renderSidebar()}
      {renderPageContent()}
    </div>
  );

  // ─── Inline mode (agent editor tab) ──────────────────────────────────────

  if (inline) {
    return (
      <div className="flex h-full flex-col bg-[var(--m-bg)] overflow-hidden">
        {innerLayout}
      </div>
    );
  }

  // ─── Overlay mode (chat mode popup — full-screen) ─────────────────────────

  return (
    <div
      className="fixed inset-0 z-50 flex"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
        onClick={onClose}
      />
      <div className="relative z-10 m-auto flex h-[min(680px,92vh)] w-[min(880px,96vw)] flex-col overflow-hidden rounded-xl border border-[var(--m-border-subtle)] bg-[var(--m-bg)] shadow-[0_0_60px_rgba(0,0,0,0.9)]">
        <div className="flex shrink-0 items-center gap-3 border-b border-[var(--m-border-subtle)] px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            aria-label={tr("settings.close")}
            className="text-[var(--m-text-muted)] transition-colors hover:text-[var(--m-text)]"
          >
            <svg
              className="h-4 w-4"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M15 19l-7-7 7-7"
              />
            </svg>
          </button>
          <h1 className="text-[15px] font-semibold text-[var(--m-text)]">{tr("settings.title")}</h1>
        </div>
        {innerLayout}
      </div>
    </div>
  );
}
