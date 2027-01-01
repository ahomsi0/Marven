"use client";

import { useState, useEffect, useRef } from "react";
import dynamic from "next/dynamic";
import type { CustomShortcut, MCPServer, PromptTemplate } from "@/types";
import type { Change } from "@/app/page/useLibrarySettings";
import { useT } from "@/lib/i18n";
import { useDialogFocus } from "@/hooks/useDialogFocus";
import { useSavedFields } from "@/hooks/useSavedFields";
import { useUpdateStatus } from "@/hooks/useUpdateStatus";
import { useOverlayGuard } from "@/lib/overlays";
import { DIALOG_SHADE } from "./AlertDialog";
import { Icon } from "./Icons";
import { IconButton } from "./IconButton";
import { MarvenLogo } from "./MarvenLogo";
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
import { ApiKeysPage } from "./settings/ApiKeysPage";
import { VoiceKeysPage } from "./settings/VoiceKeysPage";
import { ConnectorsPage } from "./settings/ConnectorsPage";
import { BrowserPage } from "./settings/BrowserPage";
import { ShortcutsPage } from "./settings/ShortcutsPage";
import { KeyboardPage } from "./settings/KeyboardPage";
import { TemplatesPage } from "./settings/TemplatesPage";
import { CommandsPage } from "./settings/CommandsPage";
import { AboutPage } from "./settings/AboutPage";
import { inputClass } from "./settings/styles";
import { PREFERENCE_PAGES, PreferencesPage, useGeneralSettings, type PreferencePage } from "./settings/general/GeneralPage";

// Loaded on demand: it pulls in the Mini Me art (~530 KB of JSON) that nothing else in this window needs.
const MiniMeSettingsPage = dynamic(() => import("./minime/MiniMeSettingsPage").then((m) => m.MiniMeSettingsPage), { ssr: false });

interface SettingsModalProps {
  shortcuts: CustomShortcut[];
  onSave: (change: Change<CustomShortcut>) => void;
  onClose: () => void;
  promptTemplates: PromptTemplate[];
  mcpServers: MCPServer[];
  onSaveTemplates: (change: Change<PromptTemplate>) => void;
  onSaveMCPServers: (change: Change<MCPServer>) => void;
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
  // Leaving a field saves it, and closing with the keyboard leaves it too.
  const close = () => {
    (document.activeElement as HTMLElement | null)?.blur();
    onClose();
  };
  const onDialogKey = useDialogFocus(dialogRef, close, !inline);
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

  // API Keys state
  const [keysSaved, setKeysSaved] = useState(false);
  const [preferredBrowser, setPreferredBrowser] = useState<string>("default");

  const [version, setVersion] = useState<string | null>(null);
  const { update, check: handleCheckUpdates } = useUpdateStatus();
  const electron =
    typeof window !== "undefined" ? (window as any).marvenElectron : null;

  const keys = useSavedFields(
    { groqApiKey: "", elevenLabsApiKey: "", nimApiKey: "", openrouterApiKey: "", openaiApiKey: "", anthropicApiKey: "", ollamaUrl: "http://localhost:11434" },
    {
      secrets: ["groqApiKey", "elevenLabsApiKey", "nimApiKey", "openrouterApiKey", "openaiApiKey", "anthropicApiKey"],
      save: async (patch) => {
        if (!electron) return;
        await electron.saveSettings(patch.ollamaUrl === undefined ? patch : { ...patch, ollamaUrl: patch.ollamaUrl.trim() });
        window.dispatchEvent(new CustomEvent("marven:settings-changed"));
      },
    },
  );

  useEffect(() => {
    if (!electron) return;
    electron.getSettings().then((s: any) => {
      keys.load({
        groqApiKey: s.groqApiKey ?? "",
        elevenLabsApiKey: s.elevenLabsApiKey ?? "",
        nimApiKey: s.nimApiKey ?? "",
        openrouterApiKey: s.openrouterApiKey ?? "",
        openaiApiKey: s.openaiApiKey ?? "",
        anthropicApiKey: s.anthropicApiKey ?? "",
        ...(s.ollamaUrl && { ollamaUrl: s.ollamaUrl }),
      });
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
  }, [workspaceRoot]);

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
  const general = useGeneralSettings({ electron, workspaceRoot, saveBackendSettings });

  function showKeysSaved() {
    setKeysSaved(true);
    setTimeout(() => setKeysSaved(false), 2500);
  }

  async function handleAutoSaveKeys() {
    if (await keys.autoSave()) showKeysSaved();
  }

  async function handleSaveKeys() {
    if (!electron) return;
    await keys.saveAll();
    showKeysSaved();
  }

  async function handleSaveBrowser(choice: string) {
    setPreferredBrowser(choice);
    if (!electron) return;
    await electron.saveSettings({ preferredBrowser: choice });
  }

  // ─── Page content renderer ───────────────────────────────────────────────

  function renderPageContent() {

    return (
      // Kept narrow so a control stays near its label in a wide window.
      <div className="mx-auto max-w-[680px] px-6 pb-12 pt-7 sm:px-8">
        <div className="mb-8">
          <h2 className="text-page font-semibold text-[var(--m-text)]">
            {tr(`settings.pages.${activePage}.title`)}
          </h2>
          <p className="mt-1 text-body text-[var(--m-text-muted)]">{tr(`settings.pages.${activePage}.description`)}</p>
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
            keys={keys.fields}
            setKey={keys.set}
            keysSaved={keysSaved}
            onAutoSave={() => void handleAutoSaveKeys()}
            onSave={handleSaveKeys}
          />
        )}

        {/* ── Speech APIs (credentials) ── */}
        {activePage === "keys-voice" && (
          <VoiceKeysPage
            hasElectron={!!electron}
            elevenLabsKey={keys.fields.elevenLabsApiKey}
            setElevenLabsKey={(value) => keys.set("elevenLabsApiKey", value)}
            keysSaved={keysSaved}
            onAutoSave={() => void handleAutoSaveKeys()}
            onSave={handleSaveKeys}
          />
        )}

        {/* ── Connectors (MCP) ── */}
        {activePage === "connectors" && <ConnectorsPage mcpList={mcpServers} onMcpListChange={onSaveMCPServers} />}

        {/* ── Browser ── */}
        {activePage === "browser" && (
          <BrowserPage preferredBrowser={preferredBrowser} onSelectBrowser={handleSaveBrowser} />
        )}

        {/* ── Shortcuts ── */}
        {activePage === "shortcuts" && <ShortcutsPage items={shortcuts} onItemsChange={onSave} />}

        {/* ── Profile ── */}
        {activePage === "profile" && <ProfileSettingsPage />}

        {/* ── Terminal ── */}
        {activePage === "terminal" && <TerminalSettingsPage />}

        {/* ── Mini Me (desktop app only) ── */}
        {activePage === "mini-me" && electron && <MiniMeSettingsPage electron={electron} />}

        {/* ── Keyboard ── */}
        {activePage === "keyboard" && <KeyboardPage />}

        {/* ── Templates ── */}
        {activePage === "templates" && <TemplatesPage templates={promptTemplates} onTemplatesChange={onSaveTemplates} />}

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
            update={update}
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
        className={`w-full rounded-md px-2.5 py-1.5 text-start text-row transition-colors ${
          isActive
            ? "bg-[var(--m-row)] font-medium text-[var(--m-text)]"
            : "text-[var(--m-text-muted)] hover:bg-[var(--m-row)] hover:text-[var(--m-text)] active:bg-[var(--m-surface-3)]"
        }`}
      >
        {tr(`settings.pages.${item}.title`)}
        {found.map((name) => (
          <span key={name} className="block truncate text-caption font-normal text-[var(--m-text-muted)]">{name}</span>
        ))}
      </button>
    );
  }

  function renderSidebar() {
    const sections = SECTIONS.map((section) => ({ ...section, items: section.items.filter(isPageAvailable) }));
    const results = search.trim() ? searchSettings(search, sections.flatMap((s) => s.items), (key) => tr(key as "settings.title")) : null;
    return (
      <aside className="flex w-[210px] shrink-0 flex-col bg-[var(--m-sidebar)]">
        <div className="relative shrink-0 px-2.5 pb-2 pt-3">
          <Icon name="magnifying-glass" className="pointer-events-none absolute start-5 top-[21px] h-3.5 w-3.5 text-[var(--m-text-faint)]" />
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
            className={`${inputClass} ps-8! [&::-webkit-search-cancel-button]:hidden`}
          />
        </div>
        <nav aria-label={tr("settings.title")} className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {results
            ? results.map(({ page, found }) => navButton(page, found))
            : sections.map((section) => (
              <div key={section.heading} className="mb-4 space-y-px last:mb-0">
                <p className="px-2.5 pb-1 pt-1.5 text-caption font-medium text-[var(--m-text-faint)]">
                  {tr(`settings.nav.${section.heading}`)}
                </p>
                {section.items.map((item) => navButton(item))}
              </div>
            ))}
          {results?.length === 0 && (
            <p role="status" className="px-2.5 py-1.5 text-ui text-[var(--m-text-muted)]">{tr("settings.searchNone")}</p>
          )}
        </nav>
      </aside>
    );
  }

  // ─── Inner layout (shared between both modes) ─────────────────────────────

  const innerLayout = (
    <div className="flex min-h-0 flex-1 overflow-hidden">
      {renderSidebar()}
      <div className="min-w-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">{renderPageContent()}</div>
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
        if (e.target === e.currentTarget) close();
      }}
    >
      <div
        className={DIALOG_SHADE}
        onClick={close}
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-dialog-title"
        tabIndex={-1}
        className="relative z-10 m-auto flex outline-none dialog-in h-[min(720px,92vh)] w-[min(920px,96vw)] flex-col overflow-hidden rounded-2xl border border-[var(--m-border-subtle)] bg-[var(--m-bg)] shadow-2xl"
      >
        <div className="flex shrink-0 items-center gap-2.5 border-b border-[var(--m-border-subtle)] py-2.5 pe-3 ps-5">
          <MarvenLogo size={20} decorative />
          <h1 id="settings-dialog-title" className="flex-1 text-title font-semibold text-[var(--m-text)]">{tr("settings.title")}</h1>
          <IconButton icon="x" label={tr("settings.close")} onClick={close} />
        </div>
        {innerLayout}
      </div>
    </div>
  );
}
