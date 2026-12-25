"use client";

import { useState, useEffect, useRef } from "react";
import dynamic from "next/dynamic";
import type { CustomShortcut, MCPServer, PromptTemplate } from "@/types";
import { useT } from "@/lib/i18n";
import { useDialogFocus } from "@/hooks/useDialogFocus";
import { useOverlayGuard } from "@/lib/overlays";
import { MemoryManager } from "./MemoryManager";
import {
  OPEN_SETTINGS_EVENT,
  clearPendingSettingsRequest,
  registerSettingsMount,
  searchSettings,
  takePendingSettingsRequest,
  type SettingsRequest,
  type SettingsRequestPage,
} from "@/lib/settingsNav";
import { TerminalSettingsPage } from "@/app/components/marven/TerminalSettingsPage";
import { ProfileSettingsPage } from "@/app/components/marven/ProfileSettingsPage";
import type { ProviderId, VoiceDiagnostics } from "./settings/types";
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
import { PREFERENCE_PAGES, PreferencesPage, useGeneralSettings, type PreferencePage } from "./settings/general/GeneralPage";

// Loaded on demand: it pulls in the Mini Me art (~530 KB of JSON) that nothing else in this window needs.
const MiniMeSettingsPage = dynamic(() => import("./minime/MiniMeSettingsPage").then((m) => m.MiniMeSettingsPage), { ssr: false });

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
  { heading: "workspace", items: ["profile", "general", "appearance", "voice", "agent", "editor", "memory", "data"] },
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
  const dialogRef = useRef<HTMLDivElement>(null);
  const onDialogKey = useDialogFocus(dialogRef, onClose, !inline);
  // `tr`, not `t`: several loops in this file already use `t` as a variable.
  const { t: tr } = useT();
  const [activePage, setActivePage] = useState<SettingsPage>("general");
  const [search, setSearch] = useState("");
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
      if (s.enabledProviders) setEnabledProviders((prev) => ({ ...prev, ...(s.enabledProviders as Record<string, boolean>) }));
      if (s.lmStudioUrl) {
        setLmStudioUrl(s.lmStudioUrl);
        persistedLmStudioUrlRef.current = s.lmStudioUrl;
      }
      if (s.llamaServerUrl) {
        setLlamaServerUrl(s.llamaServerUrl);
        persistedLlamaServerUrlRef.current = s.llamaServerUrl;
      }
      // Voice, agent, codebase indexing and inline completion settings.
      general.applySettings(s);
    });
    electron.getVersion().then(setVersion);
    const unsub = electron.onUpdateStatus((data: any) => {
      setUpdateStatus(data.type);
      setUpdateInfo(data);
    });
    return () => {
      unsub?.();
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

  // General page state; kept here so it survives switching pages.
  const general = useGeneralSettings({ electron, workspaceRoot, saveBackendSettings, elevenLabsKey, setKeysSaved });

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

        {/* ── General, Appearance, Voice, Agent, Editor, Your data ── */}
        {PREFERENCE_PAGES.includes(activePage as PreferencePage) && (
          <PreferencesPage page={activePage as PreferencePage} settings={general} voiceDiagnostics={voiceDiagnostics} />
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

  function navButton(item: SettingsPage, found: string[] = []) {
    const isActive = activePage === item;
    return (
      <button
        key={item}
        type="button"
        onClick={() => setActivePage(item)}
        aria-current={isActive ? "page" : undefined}
        className={`relative w-full px-4 py-1.5 text-start text-[13px] transition-colors ${
          isActive
            ? "bg-[var(--m-surface-2)] text-[var(--m-text)]"
            : "text-[var(--m-text-muted)] hover:bg-[var(--m-surface)] hover:text-[var(--m-text)]"
        }`}
      >
        {tr(`settings.pages.${item}.title`)}
        {found.map((name) => (
          <span key={name} className="block truncate ps-2 text-[12px] text-[var(--m-text-faint)]">{name}</span>
        ))}
      </button>
    );
  }

  function renderSidebar() {
    const sections = SECTIONS.map((section) => ({ ...section, items: section.items.filter(isPageAvailable) }));
    const results = search.trim() ? searchSettings(search, sections.flatMap((s) => s.items), (key) => tr(key as "settings.title")) : null;
    return (
      <aside className="flex w-[220px] shrink-0 flex-col border-e border-[var(--m-border-subtle)] bg-[var(--m-surface)]">
        <div className="shrink-0 px-3 pb-2 pt-3">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && results?.[0]) setActivePage(results[0].page);
              if (e.key === "Escape" && search) {
                e.preventDefault(); // clears the search instead of closing Settings
                setSearch("");
              }
            }}
            placeholder={tr("settings.search")}
            aria-label={tr("settings.search")}
            dir="auto"
            className="w-full rounded-md border border-[var(--m-border)] bg-[var(--m-bg)] px-2.5 py-1.5 text-[12px] text-[var(--m-text)] outline-none placeholder:text-[var(--m-text-faint)] focus:border-[var(--m-text-faint)] [&::-webkit-search-cancel-button]:hidden"
          />
        </div>
        <nav aria-label={tr("settings.title")} className="min-h-0 flex-1 overflow-y-auto pb-3">
          {results
            ? results.map(({ page, found }) => navButton(page, found))
            : sections.map((section) => (
              <div key={section.heading} className="mb-3 last:mb-0">
                <p className="px-4 pb-1.5 pt-1 text-[12px] font-semibold uppercase tracking-[0.18em] text-[var(--m-accent)]">
                  {tr(`settings.nav.${section.heading}`)}
                </p>
                {section.items.map((item) => navButton(item))}
              </div>
            ))}
          {results?.length === 0 && (
            <p role="status" className="px-4 py-1.5 text-[12px] text-[var(--m-text-faint)]">{tr("settings.searchNone")}</p>
          )}
        </nav>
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
      onKeyDown={onDialogKey}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
        onClick={onClose}
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-dialog-title"
        tabIndex={-1}
        className="relative z-10 m-auto flex outline-none h-[min(680px,92vh)] w-[min(880px,96vw)] flex-col overflow-hidden rounded-xl border border-[var(--m-border-subtle)] bg-[var(--m-bg)] shadow-[0_0_60px_rgba(0,0,0,0.5)]"
      >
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
          <h1 id="settings-dialog-title" className="text-[15px] font-semibold text-[var(--m-text)]">{tr("settings.title")}</h1>
        </div>
        {innerLayout}
      </div>
    </div>
  );
}
