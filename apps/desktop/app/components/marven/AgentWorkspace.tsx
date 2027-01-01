"use client";

import { useState, useRef, useEffect, useLayoutEffect, useCallback } from "react";
import type { AgentSafetyProfile, AIProvider, ApprovalScope, WorkspaceFile, AgentMessage, EditorTab, CustomShortcut, MCPServer, PromptTemplate, ImageAttachment, EditorProblem } from "@/types";
import type { VoiceState } from "@/hooks/useVoice";
import { ErrorBoundary } from "./ErrorBoundary";
import { AgentPanel } from "./AgentPanel";
import { EditorPanel } from "./EditorPanel";
import { DiffPanel } from "./DiffPanel";
import { FileExplorer } from "./FileExplorer";
import { GlobalSearchPanel } from "./GlobalSearchPanel";
import { GitPanel } from "./GitPanel";
import { WorkflowPanel } from "./WorkflowPanel";
import { WorkspaceLanding } from "./WorkspaceLanding";
import { ApprovalBar } from "./ApprovalBar";
import { Icon, type IconName } from "./Icons";
import { IconButton } from "./IconButton";
import { getBrowserBridge } from "@/lib/inAppBrowser";
import { TerminalView } from "./TerminalView";
import { useTheme } from "@/lib/theme";
import { useT } from "@/lib/i18n";
import { findSiteEntry } from "@/lib/siteEntry";
import { SettingsModal } from "./SettingsModal";
import { menuClass, menuItem, menuLine, raisedButton } from "./settings/styles";
import { QuickOpenModal } from "./QuickOpenModal";
import type { PaletteCommand } from "./CommandPalette";
import type { CodeEditorActions } from "./CodeEditor";
import { useBindingLabels } from "@/hooks/useBindingLabels";
import { Splitter } from "./Splitter";
import { useEditorShortcuts } from "@/hooks/useEditorShortcuts";
import { SymbolOutline } from "./SymbolOutline";
import { CHAT_MAX, CHAT_MIN, EDITOR_MIN, FILES_MAX, FILES_MIN, chatFitsBeside, fitPanes, fitSidePanel, sidePanelMin } from "@/lib/paneSizes";
import { useAgentLayout } from "@/lib/agentLayout";
import { lspClient } from "@/lib/editor/lspClient";
import { absolutePathToFileUrl } from "@/lib/fileUrl";
import { forgetWithUndo } from "@/lib/memoryApi";
import { MEMORY_CHANGED_EVENT } from "@/lib/memoryEvents";
import { showNotice } from "@/lib/notices";
import type { Change } from "@/app/page/useLibrarySettings";

/** Map LSP file:// URI to workspace-relative posix path. */
function uriToWorkspaceRel(uri: string, workspaceRoot: string): string | null {
  try {
    let tail = uri.replace(/^file:\/\//i, "");
    if (/^\/?[A-Za-z]:\//.test(tail) || /^[A-Za-z]:/.test(tail)) {
      tail = tail.replace(/^\//, "");
    }
    const decoded = decodeURIComponent(tail.replace(/\+/g, "%2B")).replace(/\\/g, "/");
    const root = workspaceRoot.replace(/\\/g, "/");
    const dec = decoded.replace(/\/+$/, "");
    const rt = root.replace(/\/+$/, "");
    if (dec === rt) return "";
    if (dec.startsWith(rt + "/")) return dec.slice(rt.length + 1);
  } catch {
    /* ignore */
  }
  return null;
}

// Background tasks popover — mirrors MemoryPopover's position:fixed pattern so
// it can extend past the workspace's overflow-hidden bounds. Anchors at the
// LEFT edge of the trigger and drops down to the right.
function BackgroundTasksPopover({
  anchor,
  isRunning,
  startedAt,
  onStop,
}: {
  anchor: HTMLElement | null;
  isRunning: boolean;
  startedAt: number | null;
  onStop: () => void;
}) {
  const { t } = useT();
  // Re-render every second while open so the elapsed clock advances.
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(id);
  }, []);

  const rect = anchor?.getBoundingClientRect();
  if (!rect) return null;
  const width = 280;
  const right = Math.max(8, window.innerWidth - rect.right);
  const top = rect.bottom + 6;

  const elapsedSec =
    isRunning && startedAt ? Math.max(0, Math.floor((Date.now() - startedAt) / 1000)) : 0;
  const elapsedLabel = formatElapsed(elapsedSec);

  return (
    <div
      className="pop-in fixed z-[60] rounded-xl border border-[var(--m-border-subtle)] bg-[var(--m-surface-2)] p-3.5 shadow-2xl"
      style={{ right, top, width }}
      onClick={(e) => e.stopPropagation()}
    >
      <h2 className="text-ui font-medium text-[var(--m-text)]">{t("agent.menuTasks")}</h2>
      {isRunning ? (
        <div className="mt-2.5 flex items-center gap-2.5">
          <Icon name="circle-notch" className="animate-spin text-[var(--m-accent)] [animation-duration:1.6s]" />
          <div className="min-w-0 flex-1">
            <div className="text-ui text-[var(--m-text)]">{t("panels.workspace.runInProgress")}</div>
            <div className="text-caption tabular-nums text-[var(--m-text-muted)]">{elapsedLabel}</div>
          </div>
          <button
            type="button"
            onClick={onStop}
            className={raisedButton}
          >
            {t("browser.agent.stop")}
          </button>
        </div>
      ) : (
        <p className="mt-1 text-ui text-[var(--m-text-muted)]">{t("panels.workspace.noTasks")}</p>
      )}
    </div>
  );
}

function formatElapsed(seconds: number): string {
  const mm = Math.floor(seconds / 60);
  const ss = seconds % 60;
  return `${mm.toString().padStart(2, "0")}:${ss.toString().padStart(2, "0")}`;
}

// Memory popover — uses position:fixed with viewport coordinates so it can
// extend past the workspace's overflow-hidden bounds. Anchors at the LEFT edge
// of the trigger button and drops down to the right.
function MemoryPopover({
  anchor,
  scopes,
  onClear,
}: {
  anchor: HTMLElement | null;
  scopes: { global: string[]; project: string[]; conversation: string[] };
  onClear: (scope?: "global" | "project" | "conversation") => void;
}) {
  const { t } = useT();
  const rect = anchor?.getBoundingClientRect();
  if (!rect) return null;
  const width = 340;
  // Left-align with the button; clamp so the right edge stays on-screen.
  const left = Math.min(window.innerWidth - width - 8, Math.max(8, rect.left));
  const top = rect.bottom + 6;

  const sections = [
    { key: "global", label: t("settings.memory.global"), entries: scopes.global },
    { key: "project", label: t("panels.workspace.memoryProject"), entries: scopes.project },
    { key: "conversation", label: t("access.conversation"), entries: scopes.conversation },
  ] as const;
  const visibleSections = sections.filter((section) => section.entries.length > 0);

  return (
    <div
      className="pop-in fixed z-[60] overflow-hidden rounded-xl border border-[var(--m-border-subtle)] bg-[var(--m-surface-2)] shadow-2xl"
      style={{ left, top, width }}
    >
      <div className="flex items-center justify-between gap-2 pt-2.5 pb-1 ps-3.5 pe-2">
        <h2 className="text-ui font-medium text-[var(--m-text)]">{t("panels.workspace.memoryTitle")}</h2>
        <button
          type="button"
          onClick={() => onClear()}
          className="h-7 rounded-md px-2 text-ui text-[var(--m-text-muted)] transition-colors duration-150 hover:bg-[var(--m-danger)]/10 hover:text-[var(--m-danger)]"
        >
          {t("settings.memory.clearAll")}
        </button>
      </div>
      <div className="max-h-72 space-y-3 overflow-y-auto pb-3.5">
        {visibleSections.length === 0 ? (
          <p className="px-3.5 text-ui text-[var(--m-text-muted)]">{t("panels.workspace.noMemories")}</p>
        ) : (
          visibleSections.map((section) => (
            <div key={section.key}>
              <div className="flex items-center justify-between gap-2 ps-3.5 pe-2">
                <h3 className="text-caption font-medium text-[var(--m-text-faint)]">{section.label}</h3>
                <button
                  type="button"
                  onClick={() => onClear(section.key)}
                  className="h-7 rounded-md px-2 text-caption text-[var(--m-text-muted)] transition-colors duration-150 hover:bg-[var(--m-danger)]/10 hover:text-[var(--m-danger)]"
                >
                  {t("panels.workspace.clearScope")}
                </button>
              </div>
              <div className="space-y-2 px-3.5">
                {section.entries.map((entry, i) => (
                  <div key={`${section.key}-${i}`} dir="auto" className="break-words text-ui text-[var(--m-text)]">
                    {entry}
                  </div>
                ))}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

// View menu (top-right kebab) — quick access to panels, preview, tasks, plan.
interface ViewMenuItem {
  key: string;
  label: string;
  icon: IconName;
  hint?: string;
  badge?: boolean;
  onClick: () => void;
  disabled?: boolean;
  /** Draw a separator above this item. */
  dividerBefore?: boolean;
}

function ViewMenu({ anchor, items, onClose }: { anchor: HTMLElement | null; items: ViewMenuItem[]; onClose: () => void }) {
  const rect = anchor?.getBoundingClientRect();
  if (!rect) return null;
  const width = 236;
  // Hang from the button's end edge (its right in LTR, its left in RTL).
  const rtl = document.documentElement.dir === "rtl";
  const position = rtl
    ? { left: Math.max(8, rect.left) }
    : { right: Math.max(8, window.innerWidth - rect.right) };
  const top = rect.bottom + 6;
  return (
    <div
      role="menu"
      className={`fixed z-[60] ${menuClass}`}
      style={{ ...position, top, width }}
      onClick={(e) => e.stopPropagation()}
    >
      {items.map((it) => (
        <div key={it.key}>
          {it.dividerBefore && <div className={menuLine} />}
          <button
            type="button"
            role="menuitem"
            disabled={it.disabled}
            onClick={() => { it.onClick(); onClose(); }}
            className={menuItem}
          >
            <span className="relative flex shrink-0 text-[var(--m-text-muted)]">
              <Icon name={it.icon} />
              {it.badge && <span className="absolute -end-0.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-[var(--m-accent)]" />}
            </span>
            <span className="flex-1">{it.label}</span>
            {it.hint && <span dir="ltr" className="text-caption text-[var(--m-text-faint)]">{it.hint}</span>}
          </button>
        </div>
      ))}
    </div>
  );
}

function formatRelativeTime(iso: string): string {
  const then = new Date(iso).getTime();
  if (isNaN(then)) return iso;
  const diffSec = Math.round((Date.now() - then) / 1000);
  if (diffSec < 60) return "just now";
  if (diffSec < 3600) return `${Math.round(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.round(diffSec / 3600)}h ago`;
  if (diffSec < 604800) return `${Math.round(diffSec / 86400)}d ago`;
  return new Date(iso).toLocaleDateString();
}

interface AgentWorkspaceProps {
  /** When the app sidebar is hidden, this header shows the button that reopens it. */
  sidebarOpen?: boolean;
  onOpenSidebar?: () => void;
  messages: AgentMessage[];
  input: string;
  isRunning: boolean;
  error: string | null;
  provider: string;
  model: string;
  tokenUsage: import("@/types").TokenUsage;
  speechEnabled: boolean;
  wakeEnabled: boolean;
  voiceState: VoiceState;
  isVoiceSupported: boolean;
  voiceError: string | null;
  sttProvider: "local" | "groq";
  ttsProvider: "system" | "elevenlabs";
  isSpeakingNow: boolean;
  lastHeard: string;
  workspaceRoot: string | null;
  files: WorkspaceFile[];
  selectedFilePath: string | null;
  fileContent: string;
  fileError?: string | null;
  isFileLoading: boolean;
  isFileDirty: boolean;
  terminalOutput: string;
  onModelSelect: (provider: AIProvider, model: string) => void;
  onToggleSpeech: () => void;
  onToggleWakeWord: () => void;
  onInputChange: (value: string) => void;
  onSend: () => void;
  mentions?: import("@/types").Mention[];
  onMentionsChange: React.Dispatch<React.SetStateAction<import("@/types").Mention[]>>;
  /** Messages waiting for the agent to finish. */
  queued?: { id: string; text: string }[];
  onEditQueued?: (id: string) => void;
  onRemoveQueued?: (id: string) => void;
  onStop: () => void;
  onSlashCommand: (cmd: string) => void;
  onOpenFolder: () => void;
  onSelectFile: (path: string) => void;
  onFileContentChange: (value: string) => void;
  onSaveFile: () => void;
  onCloseFile?: () => void;
  onRefreshFiles: () => void;
  checkpoints?: string[];
  liveTerminalOutput?: string;
  onApproveToolCall?: (callId: string, accept: boolean, scope?: ApprovalScope) => void;
  recentWorkspaces?: string[];
  onSelectRecent?: (path: string) => void;
  onOpenSettings?: () => void;
  // Multi-tab props
  openTabs: EditorTab[];
  activeTabIndex: number;
  fileBuffers: Map<string, { content: string; dirty: boolean; loading: boolean }>;
  onApplyWorkspaceEdit?: (edit: import("@/types").LspWorkspaceEdit) => Promise<void>;
  inlineCompletions?: import("@/lib/completion/settingsClient").InlineCompletionSettings | null;
  onSelectTab: (index: number) => void;
  onCloseTab: (index: number) => void;
  onReorderTabs: (from: number, to: number) => void;
  // Settings tab props (needed when settings tab is active)
  shortcuts: CustomShortcut[];
  promptTemplates: PromptTemplate[];
  mcpServers: MCPServer[];
  onSaveShortcuts: (change: Change<CustomShortcut>) => void;
  onSaveTemplates: (change: Change<PromptTemplate>) => void;
  onSaveMCPServers: (change: Change<MCPServer>) => void;
  attachments?: ImageAttachment[];
  onAttachmentsChange?: (attachments: ImageAttachment[]) => void;
  onAgentVoiceClick?: () => void;
  planMode?: boolean;
  onPlanModeChange?: (v: boolean) => void;
  liteAgentMode?: boolean;
  onOpenPreviewTab?: (url: string) => void;
  /** Opens the site's index.html and its preview tab. */
  onPreviewSite?: () => void;
  onOpenRestTab?: () => void;
  onJumpToLine?: (path: string, line: number) => void;
  conversationId?: string | null;
  onEditorScroll?: (scrollTop: number) => void;
  onEditAgentUserMessage?: (messageId: string, newContent: string) => void | Promise<void>;
  /** The message being read aloud, if any. */
  readingId: string | null;
  onReadAloud: (id: string, text: string) => void;
  onRunAgentPrompt?: (prompt: string) => void;
  /** What the agent may do in this folder. */
  access?: AgentSafetyProfile;
  onAccessChange?: (access: AgentSafetyProfile) => void;
  /** Allow edits in this folder and carry on with a request it refused. */
  onAllowEdits?: () => void;
  /** What the running agent is waiting for, if anything. */
  waitingApproval?: string | null;
  /** Opens the app-wide command palette (mounted by the layout). */
  onOpenCommandPalette?: () => void;
  /** The workspace's own palette commands are published here while mounted. */
  paletteCommandsRef?: React.MutableRefObject<PaletteCommand[]>;
  /** The in-app browser panel beside the workspace (desktop app only). */
  browserOpen?: boolean;
  onToggleBrowser?: () => void;
}

export function AgentWorkspace({
  sidebarOpen = true,
  onOpenSidebar,
  messages,
  input,
  isRunning,
  error,
  provider,
  model,
  tokenUsage,
  speechEnabled,
  wakeEnabled,
  voiceState,
  isVoiceSupported,
  voiceError,
  sttProvider,
  ttsProvider,
  isSpeakingNow,
  lastHeard,
  workspaceRoot,
  files,
  selectedFilePath,
  fileContent,
  fileError,
  isFileLoading,
  isFileDirty,
  terminalOutput,
  onModelSelect,
  onToggleSpeech,
  onToggleWakeWord,
  onInputChange,
  onSend,
  mentions,
  onMentionsChange,
  queued,
  onEditQueued,
  onRemoveQueued,
  onStop,
  onSlashCommand,
  onOpenFolder,
  onSelectFile,
  onFileContentChange,
  onSaveFile,
  onCloseFile,
  onRefreshFiles,
  checkpoints = [],
  liveTerminalOutput,
  onApproveToolCall,
  recentWorkspaces = [],
  onSelectRecent,
  onOpenSettings,
  openTabs,
  activeTabIndex,
  fileBuffers,
  onApplyWorkspaceEdit,
  inlineCompletions,
  onSelectTab,
  onCloseTab,
  onReorderTabs,
  shortcuts,
  promptTemplates,
  mcpServers,
  onSaveShortcuts,
  onSaveTemplates,
  onSaveMCPServers,
  attachments,
  onAttachmentsChange,
  onAgentVoiceClick,
  planMode,
  onPlanModeChange,
  liteAgentMode,
  onOpenPreviewTab,
  onPreviewSite,
  onOpenRestTab,
  onJumpToLine,
  conversationId,
  onEditorScroll,
  onEditAgentUserMessage,
  readingId,
  onReadAloud,
  onRunAgentPrompt,
  access,
  onAccessChange,
  onAllowEdits,
  waitingApproval,
  onOpenCommandPalette,
  paletteCommandsRef,
  browserOpen,
  onToggleBrowser,
}: AgentWorkspaceProps) {
  const { t } = useT();
  const { theme } = useTheme();
  const [showExplorer, setShowExplorer] = useState(() => {
    if (typeof window === "undefined") return true;
    return localStorage.getItem("marven-show-explorer") !== "false";
  });
  const [showOutline, setShowOutline] = useState(true);
  // The editor's bottom panel (terminal / problems) starts closed and remembers
  // its last state; the status bar's Terminal button brings it back.
  const [showTerminal, setShowTerminal] = useState(() => {
    if (typeof window === "undefined") return false;
    return localStorage.getItem("marven-editor-terminal") === "true";
  });
  useEffect(() => {
    try { localStorage.setItem("marven-editor-terminal", String(showTerminal)); } catch { /* ignore */ }
  }, [showTerminal]);
  const [editorBottomTab, setEditorBottomTab] = useState<"terminal" | "problems">("terminal");
  // Agent-first layout: the conversation is the page; files/editor/terminal and
  // the diff live in a slide-in panel. `drawerOpen` is that panel, `drawerView`
  // picks what it shows: Code (files + editor), Changes (diff) or Terminal.
  const [drawerOpen, setDrawerOpen] = useState(() => {
    if (typeof window === "undefined") return true;
    return localStorage.getItem("marven-agent-drawer") === "true";
  });
  const [drawerView, setDrawerView] = useState<"code" | "diff">("code");
  const showDiff = drawerView === "diff";
  // Chat first: the chat is the page and the workspace a panel beside it, so
  // closing a view closes the panel instead of going back to the editor.
  const chatFirst = useAgentLayout() === "chat-first";
  const changesUp = drawerOpen && showDiff;
  function closeChanges() {
    if (chatFirst) setDrawerOpen(false);
    else setDrawerView("code");
  }
  const toggleChanges = () => (changesUp ? closeChanges() : openDrawer("diff"));
  // The workspace view is up — showing the editor or, in its place, Changes.
  const codeMode = drawerOpen;
  // How the Editor view shares the screen: "hybrid" docks the agent chat beside
  // the editor; "full" gives the editor the whole workspace.
  const [editorLayout, setEditorLayoutState] = useState<"hybrid" | "full">(() => {
    if (typeof window === "undefined") return "hybrid";
    return localStorage.getItem("marven-editor-layout") === "full" ? "full" : "hybrid";
  });
  function setEditorLayout(next: "hybrid" | "full") {
    setEditorLayoutState(next);
    try { localStorage.setItem("marven-editor-layout", next); } catch { /* ignore */ }
  }
  function openDrawer(view: "code" | "diff") {
    setDrawerOpen(true);
    setDrawerView(view);
  }
  // Terminal — the editor's bottom panel, like other editors. Opening it from
  // the chat page brings up the workspace with the terminal showing; it never
  // replaces the editor.
  const terminalPanelUp = drawerOpen && showTerminal && editorBottomTab === "terminal";
  function toggleTerminalView() {
    if (terminalPanelUp) {
      setShowTerminal(false);
      // Nothing else to show: the panel was only there for the terminal.
      if (chatFirst && !showDiff && activeTabIndex < 0) setDrawerOpen(false);
      return;
    }
    if (!drawerOpen) openDrawer("code");
    setEditorBottomTab("terminal");
    setShowTerminal(true);
  }
  const toggleTerminalShortcut = toggleTerminalView;
  const showProblems = () => {
    setEditorBottomTab("problems");
    setShowTerminal(true);
    if (!drawerOpen) openDrawer("code");
  };
  const openRest = () => {
    onOpenRestTab?.();
    openDrawer("code");
  };
  const [quickOpen, setQuickOpen] = useState(false);
  // Find / Replace bar state — lives here so ⌘F / ⌘⌥F shortcuts registered via
  // useEditorShortcuts can drive it. EditorPanel reads the props and renders
  // the bar + highlight overlay; navigation/replace actions stay inside the
  // panel via a ref-exposed action set.
  const [findOpen, setFindOpen] = useState(false);
  const [replaceVisible, setReplaceVisible] = useState(false);
  const findActionsRef = useRef<{
    next: () => void;
    prev: () => void;
    focus: () => void;
    triggerInlineEdit: () => void;
  } | null>(null);
  // Global search (⌘⇧F) — when true, the left column shows GlobalSearchPanel
  // instead of FileExplorer. We restore the explorer when closed.
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
  // Git panel (⌥G) — when true, the left column shows GitPanel instead of
  // FileExplorer/GlobalSearch. Persisted across sessions.
  const [showGitPanel, setShowGitPanel] = useState(() => {
    if (typeof window === "undefined") return false;
    return localStorage.getItem("marven-show-git") === "true";
  });
  const [showWorkflowPanel, setShowWorkflowPanel] = useState(() => {
    if (typeof window === "undefined") return false;
    return localStorage.getItem("marven-show-workflow") === "true";
  });
  // Handle on the underlying CodeEditor so we can scroll to a specific line
  // after the global-search panel triggers a file open.
  const editorActionsRef = useRef<CodeEditorActions | null>(null);
  const [isWindows, setIsWindows] = useState(false);
  useEffect(() => {
    const el = (window as unknown as { marvenElectron?: { platform?: string } }).marvenElectron;
    setIsWindows(el?.platform === "win32");
  }, []);
  // Pending jump from a global-search click. Held in state (not just a ref) so
  // that re-clicking a match in the SAME file fires the effect again — refs
  // don't trigger re-renders. The token bumps on each request to force the
  // effect to re-evaluate even when path/line/col are identical.
  const [pendingJump, setPendingJump] = useState<
    { path: string; line: number; col: number; token: number } | null
  >(null);

  const [lspProblems, setLspProblems] = useState<EditorProblem[]>([]);

  useEffect(() => {
    setLspProblems([]);
  }, [workspaceRoot]);

  useEffect(() => {
    const unsub = lspClient.onNotification((n) => {
      if (n.method !== "textDocument/publishDiagnostics") return;
      if (!workspaceRoot) return;
      const p = n.params as {
        uri: string;
        diagnostics: Array<{
          range: { start: { line: number; character: number } };
          message: string;
          severity?: number;
        }>;
      };
      const rel = uriToWorkspaceRel(p.uri, workspaceRoot);
      if (rel === null) return;
      setLspProblems((prev) => {
        const others = prev.filter((x) => x.path !== rel);
        if (!p.diagnostics.length) return others;
        const mapped: EditorProblem[] = p.diagnostics.map((d) => ({
          path: rel,
          line: d.range.start.line,
          column: d.range.start.character,
          message: d.message,
          severity:
            d.severity === 2 ? "warning" : d.severity === 3 || d.severity === 4 ? "info" : "error",
        }));
        return [...others, ...mapped].sort(
          (a, b) => a.path.localeCompare(b.path) || a.line - b.line || a.column - b.column,
        );
      });
    });
    return unsub;
  }, [workspaceRoot]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      localStorage.setItem("marven-show-explorer", String(showExplorer));
    }
  }, [showExplorer]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      localStorage.setItem("marven-agent-drawer", String(drawerOpen));
    }
  }, [drawerOpen]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      localStorage.setItem("marven-show-git", String(showGitPanel));
    }
  }, [showGitPanel]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      localStorage.setItem("marven-show-workflow", String(showWorkflowPanel));
    }
  }, [showWorkflowPanel]);

  const [memoryScopes, setMemoryScopes] = useState<{ global: string[]; project: string[]; conversation: string[] }>({
    global: [],
    project: [],
    conversation: [],
  });
  const [memoryOpen, setMemoryOpen] = useState(false);
  const memoryRef = useRef<HTMLDivElement>(null);
  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  const viewMenuRef = useRef<HTMLDivElement>(null);
  const [tasksOpen, setTasksOpen] = useState(false);
  const tasksRef = useRef<HTMLDivElement>(null);
  const agentRunStartedAtRef = useRef<number | null>(null);
  const wasRunningRef = useRef(false);

  // Track the start time of an agent run so the Background tasks popover can
  // display elapsed time. Flip false → true: stamp now. Flip true → false:
  // clear. (We don't reset when transitioning false→false.)
  useEffect(() => {
    if (isRunning && !wasRunningRef.current) {
      agentRunStartedAtRef.current = Date.now();
    } else if (!isRunning && wasRunningRef.current) {
      agentRunStartedAtRef.current = null;
    }
    wasRunningRef.current = isRunning;
  }, [isRunning]);

  useEffect(() => {
    if (!viewMenuOpen) return;
    function handleOutside(e: MouseEvent) {
      if (viewMenuRef.current && !viewMenuRef.current.contains(e.target as Node)) {
        setViewMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [viewMenuOpen]);

  useEffect(() => {
    if (!tasksOpen) return;
    function handleOutside(e: MouseEvent) {
      if (tasksRef.current && !tasksRef.current.contains(e.target as Node)) {
        setTasksOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [tasksOpen]);

  // Sequence guard so a stale response can't overwrite the newer
  // conversation's scopes after rapid switches.
  const memoryFetchSeqRef = useRef(0);
  function refreshMemory() {
    const requestId = ++memoryFetchSeqRef.current;
    const params = new URLSearchParams();
    if (workspaceRoot) params.set("workspaceRoot", workspaceRoot);
    if (conversationId) params.set("conversationId", conversationId);
    fetch(`/api/memory${params.toString() ? `?${params.toString()}` : ""}`)
      .then((r) => r.json())
      .then((d) => {
        if (requestId !== memoryFetchSeqRef.current) return;
        setMemoryScopes({
          global: Array.isArray(d?.scopes?.global) ? d.scopes.global : [],
          project: Array.isArray(d?.scopes?.project) ? d.scopes.project : [],
          conversation: Array.isArray(d?.scopes?.conversation) ? d.scopes.conversation : [],
        });
      })
      .catch(() => {});
  }

  useEffect(() => {
    refreshMemory();
    window.addEventListener(MEMORY_CHANGED_EVENT, refreshMemory);
    return () => window.removeEventListener(MEMORY_CHANGED_EVENT, refreshMemory);
  }, [workspaceRoot, conversationId]);

  const hasMounted = useRef(false);
  useEffect(() => {
    if (!hasMounted.current) {
      hasMounted.current = true;
      return;
    }
    if (!isRunning) {
      refreshMemory();
    }
  }, [isRunning]);

  useEffect(() => {
    if (!memoryOpen) return;
    function handleOutside(e: MouseEvent) {
      if (memoryRef.current && !memoryRef.current.contains(e.target as Node)) {
        setMemoryOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [memoryOpen]);

  const memoryLineCount = memoryScopes.global.length + memoryScopes.project.length + memoryScopes.conversation.length;

  // ── Explorer panel (left) drag ────────────────────────────────────────────
  const [explorerWidth, setExplorerWidth] = useState(() => {
    if (typeof window === "undefined") return 240;
    return Math.min(FILES_MAX, Math.max(FILES_MIN, Number(localStorage.getItem("marven-explorer-width") ?? 240) || 240));
  });
  const isExplorerDragging = useRef(false);
  const explorerDragStartX = useRef(0);
  const explorerDragStartWidth = useRef(0);
  const explorerMaxRef = useRef(FILES_MAX);

  useEffect(() => {
    function onMouseMove(e: MouseEvent) {
      if (!isExplorerDragging.current) return;
      const rtl = document.documentElement.dir === "rtl";
      const delta = rtl ? explorerDragStartX.current - e.clientX : e.clientX - explorerDragStartX.current;
      const next = Math.min(explorerMaxRef.current, Math.max(FILES_MIN, explorerDragStartWidth.current + delta));
      setExplorerWidth(next);
    }
    function onMouseUp() {
      if (!isExplorerDragging.current) return;
      isExplorerDragging.current = false;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    }
    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("mouseup", onMouseUp);
    return () => {
      document.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("mouseup", onMouseUp);
    };
  }, []);

  useEffect(() => {
    localStorage.setItem("marven-explorer-width", String(explorerWidth));
  }, [explorerWidth]);

  function startExplorerDrag(e: React.MouseEvent) {
    e.preventDefault();
    isExplorerDragging.current = true;
    explorerDragStartX.current = e.clientX;
    explorerDragStartWidth.current = panes.files ?? explorerWidth;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
  }

  // ── Chat column drag (Hybrid editor layout) ───────────────────────────────
  const [chatWidth, setChatWidth] = useState(() => {
    if (typeof window === "undefined") return 400;
    return Math.min(CHAT_MAX, Math.max(CHAT_MIN, Number(localStorage.getItem("marven-agent-chat-width") ?? 400) || 400));
  });
  // Chat first: the side panel is what gets dragged. null: its default share.
  const [panelWidth, setPanelWidth] = useState<number | null>(() => {
    if (typeof window === "undefined") return null;
    return Number(localStorage.getItem("marven-agent-panel-width")) || null;
  });
  const isChatDragging = useRef(false);
  const sideMinRef = useRef(CHAT_MIN);
  const chatDragStartX = useRef(0);
  const chatDragStartWidth = useRef(0);
  const chatMaxRef = useRef(CHAT_MAX);

  useEffect(() => {
    function onMouseMove(e: MouseEvent) {
      if (!isChatDragging.current) return;
      const rtl = document.documentElement.dir === "rtl";
      const delta = rtl ? e.clientX - chatDragStartX.current : chatDragStartX.current - e.clientX;
      const width = Math.min(chatMaxRef.current, Math.max(sideMinRef.current, chatDragStartWidth.current + delta));
      if (chatFirst) setPanelWidth(width);
      else setChatWidth(width);
    }
    function onMouseUp() {
      if (!isChatDragging.current) return;
      isChatDragging.current = false;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      if (!chatFirst) localStorage.setItem("marven-agent-chat-width", String(chatWidth));
      else if (panelWidth !== null) localStorage.setItem("marven-agent-panel-width", String(panelWidth));
    }
    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("mouseup", onMouseUp);
    return () => {
      document.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("mouseup", onMouseUp);
    };
  }, [chatWidth, panelWidth, chatFirst]);

  function startChatDrag(e: React.MouseEvent) {
    e.preventDefault();
    isChatDragging.current = true;
    chatDragStartX.current = e.clientX;
    chatDragStartWidth.current = side ? side.panel : panes.chat ?? chatWidth;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
  }

  // ── Sharing the width (lib/paneSizes.ts) ──────────────────────────────────
  const [panesEl, setPanesEl] = useState<HTMLDivElement | null>(null);
  const [panesWidth, setPanesWidth] = useState(0);
  // The side panel used last: it stays when only one fits beside the editor.
  const [lastPane, setLastPane] = useState<"files" | "chat">("chat");
  useLayoutEffect(() => {
    if (!panesEl) return;
    const measure = () => setPanesWidth(panesEl.clientWidth);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(panesEl);
    return () => observer.disconnect();
  }, [panesEl]);
  const side = chatFirst
    ? fitSidePanel(panesWidth, { files: showExplorer && !showDiff ? explorerWidth : null, panel: panelWidth }, lastPane)
    : null;
  const panes = side ?? fitPanes(
    panesWidth,
    { files: showExplorer ? explorerWidth : null, chat: editorLayout === "hybrid" ? chatWidth : null },
    lastPane,
  );
  const chatDocked = codeMode && panes.chat !== null;
  const filesColumnUp = codeMode && panes.files !== null;
  if (panesWidth > 0) {
    explorerMaxRef.current = Math.max(FILES_MIN, Math.min(FILES_MAX, panesWidth - EDITOR_MIN - (panes.chat ?? 0)));
    sideMinRef.current = side ? sidePanelMin(panes.files) : CHAT_MIN;
    chatMaxRef.current = side
      ? panesWidth - CHAT_MIN
      : Math.max(CHAT_MIN, Math.min(CHAT_MAX, panesWidth - EDITOR_MIN - (panes.files ?? 0)));
  }

  /** The conversation, beside the editor or, in a narrow window, instead of it. */
  function showChat() {
    setEditorLayout("hybrid");
    setLastPane("chat");
    if (!chatFitsBeside(panesWidth)) setDrawerOpen(false);
  }

  // What the column on the start side holds; only one of these at a time.
  type Column = "files" | "search" | "git" | "workflow";
  const column: Column = showWorkflowPanel && workspaceRoot ? "workflow" : showGitPanel && workspaceRoot ? "git" : globalSearchOpen ? "search" : "files";
  function showColumn(kind: Column) {
    setShowWorkflowPanel(kind === "workflow");
    setShowGitPanel(kind === "git");
    setGlobalSearchOpen(kind === "search");
    setShowExplorer(true);
    setLastPane("files");
    openDrawer("code");
  }
  /** Opens a panel wherever it is hidden; closes it only when it's the one on screen. */
  function toggleColumn(kind: Exclude<Column, "files">) {
    if (filesColumnUp && column === kind) showColumn("files");
    else showColumn(kind);
  }
  function toggleExplorer() {
    if (filesColumnUp) setShowExplorer(false);
    else showColumn(column);
  }
  const filesTabUp = filesColumnUp && drawerView === "code" && column === "files";
  function openFind(replace: boolean) {
    if (!drawerOpen && selectedFilePath) openDrawer("code");
    setFindOpen(true);
    setReplaceVisible(replace);
    // If already open, refocus the search input + select its text. Schedule
    // after state updates flush so the EditorPanel's ref is hooked up.
    requestAnimationFrame(() => findActionsRef.current?.focus());
  }

  // Open the workspace panel when a file gets opened — by you or by the agent —
  // but not for the file restored on first render.
  const lastSelectedRef = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (lastSelectedRef.current !== undefined && selectedFilePath && selectedFilePath !== lastSelectedRef.current) {
      // Opening the editor on its own (e.g. the agent opened a file) shouldn't
      // hide the conversation, so it opens in Hybrid for this time, and not at
      // all while the agent works in a window too narrow for both.
      if (!codeMode && editorLayout === "full") setEditorLayoutState("hybrid");
      // In Chat first the agent never opens the panel by itself.
      if (codeMode || !isRunning || (!chatFirst && chatFitsBeside(panesWidth))) openDrawer("code");
    }
    lastSelectedRef.current = selectedFilePath ?? null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedFilePath]);

  // ── Keyboard shortcuts ────────────────────────────────────────────────────
  const keys = useBindingLabels();
  useEditorShortcuts({
    "save-file": onSaveFile,
    "close-tab": () => onCloseTab(activeTabIndex),
    "toggle-sidebar": toggleExplorer,
    "toggle-terminal": toggleTerminalShortcut,
    // The chat is always visible now; this shortcut toggles the workspace panel.
    "toggle-chat": () => setDrawerOpen((v) => !v),
    "quick-open": () => setQuickOpen(true),
    "find": () => openFind(false),
    "find-replace": () => openFind(true),
    "next-match": () => findActionsRef.current?.next(),
    "prev-match": () => findActionsRef.current?.prev(),
    "inline-ai-edit": () => findActionsRef.current?.triggerInlineEdit(),
    "global-search": () => toggleColumn("search"),
    "git-panel": () => toggleColumn("git"),
  });

  // ── Global-search match-click flow ───────────────────────────────────────
  // When the user clicks a search result, we (1) open the file via the
  // existing onSelectFile prop and (2) stash the target line in state. The
  // effect below watches selectedFilePath + the buffer's loading state and
  // fires scrollToLine once both line up. The `token` field ensures repeat
  // clicks on the SAME line still trigger the effect.
  const jumpTokenRef = useRef(0);
  function handleSelectMatch(relPath: string, line: number, col: number) {
    jumpTokenRef.current += 1;
    setPendingJump({ path: relPath, line, col, token: jumpTokenRef.current });
    onSelectFile(relPath);
  }

  const handleProblemSelect = useCallback(
    (path: string, line0: number, col0: number) => {
      jumpTokenRef.current += 1;
      setPendingJump({ path, line: line0 + 1, col: col0 + 1, token: jumpTokenRef.current });
      onSelectFile(path);
    },
    [onSelectFile],
  );

  // selectedFilePath is the absolute or workspace-relative path stored by the
  // parent; the search panel emits the relative path it got from grep. We
  // compare by suffix so either form matches.
  const isPendingPathActive =
    pendingJump && selectedFilePath
      ? selectedFilePath === pendingJump.path ||
        selectedFilePath.endsWith("/" + pendingJump.path) ||
        (workspaceRoot && selectedFilePath === workspaceRoot + "/" + pendingJump.path)
      : false;

  // Look up the loading state of the active buffer. The Map's key is the same
  // path that appears in openTabs — either the workspace-relative form or the
  // absolute form depending on how the file was opened.
  const activeBufferKey = selectedFilePath ?? "";
  const activeBuffer = fileBuffers.get(activeBufferKey);
  const isActiveBufferLoading = activeBuffer?.loading ?? false;

  useEffect(() => {
    if (!pendingJump) return;
    if (!isPendingPathActive) return;
    if (isActiveBufferLoading) return;
    // Defer one frame so the CodeEditor's value-update effect has dispatched
    // its setState into the view.
    const id = requestAnimationFrame(() => {
      editorActionsRef.current?.scrollToLine(pendingJump.line, pendingJump.col);
      editorActionsRef.current?.focus();
      setPendingJump(null);
    });
    return () => cancelAnimationFrame(id);
  }, [pendingJump, isPendingPathActive, isActiveBufferLoading]);

  // ── Command Palette commands (shown by the layout's palette in agent mode) ──
  const paletteCommands: PaletteCommand[] = [
    { id: "save-file", label: t("palette.agent.saveFile"), keybinding: keys("save-file"), action: onSaveFile },
    { id: "close-tab", label: t("palette.agent.closeTab"), keybinding: keys("close-tab"), action: () => onCloseTab(activeTabIndex) },
    { id: "toggle-explorer", label: t("palette.agent.toggleExplorer"), keybinding: keys("toggle-sidebar"), action: toggleExplorer },
    { id: "toggle-terminal", label: t("palette.agent.toggleTerminal"), keybinding: keys("toggle-terminal"), action: toggleTerminalShortcut },
    { id: "problems", label: t("palette.agent.problems"), action: showProblems },
    { id: "rename-symbol", label: t("palette.agent.renameSymbol"), keybinding: "F2", action: () => void editorActionsRef.current?.renameSymbol?.() },
    { id: "toggle-workspace-panel", label: t("palette.agent.toggleWorkspacePanel"), keybinding: keys("toggle-chat"), action: () => setDrawerOpen((v) => !v) },
    { id: "quick-open", label: t("palette.agent.quickOpen"), keybinding: keys("quick-open"), action: () => setQuickOpen(true) },
    { id: "find", label: t("palette.agent.find"), keybinding: keys("find"), action: () => openFind(false) },
    { id: "find-replace", label: t("palette.agent.findReplace"), keybinding: keys("find-replace"), action: () => openFind(true) },
    { id: "search-files", label: t("palette.agent.searchFiles"), keybinding: keys("global-search"), action: () => showColumn("search") },
    { id: "inline-edit", label: t("palette.agent.inlineEdit"), keybinding: keys("inline-ai-edit"), action: () => findActionsRef.current?.triggerInlineEdit() },
    { id: "vcs-panel", label: t("palette.agent.gitPanel"), keybinding: keys("git-panel"), action: () => toggleColumn("git") },
    { id: "workflow", label: t("palette.agent.workflow"), action: () => toggleColumn("workflow") },
    { id: "open-folder", label: t("palette.agent.openFolder"), action: onOpenFolder },
    { id: "toggle-diff", label: t("palette.agent.toggleDiff"), action: toggleChanges },
    { id: "new-rest-request", label: t("palette.agent.newRestRequest"), action: openRest },
  ];

  // Landing page when no workspace is open AND no settings tab is open
  const hasSettingsTab = openTabs.some((t) => t.kind === "settings");
  const onLanding = !workspaceRoot && !hasSettingsTab;

  // Publish the commands to the layout's palette; the landing page only offers
  // opening a folder. Runs every render so actions never go stale.
  useEffect(() => {
    if (!paletteCommandsRef) return;
    paletteCommandsRef.current = onLanding
      ? paletteCommands.filter((c) => c.id === "open-folder")
      : paletteCommands;
  });
  useEffect(() => {
    if (!paletteCommandsRef) return;
    return () => { paletteCommandsRef.current = []; };
  }, [paletteCommandsRef]);

  if (onLanding) {
    return (
      <WorkspaceLanding
        recentWorkspaces={recentWorkspaces}
        onOpenFolder={onOpenFolder}
        onSelectRecent={(p) => onSelectRecent?.(p)}
        onOpenSettings={() => onOpenSettings?.()}
      />
    );
  }

  const agentPanel = (
    <AgentPanel
      conversationId={conversationId}
          messages={messages}
          input={input}
          isRunning={isRunning}
          error={error}
          provider={provider as import("@/types").AIProvider}
          selectedModel={model}
          tokenUsage={tokenUsage}
          onModelSelect={onModelSelect}
          onInputChange={onInputChange}
          onSend={onSend}
          mentions={mentions}
          onMentionsChange={onMentionsChange}
          queued={queued}
          onEditQueued={onEditQueued}
          onRemoveQueued={onRemoveQueued}
          onStop={onStop}
          onSlashCommand={onSlashCommand}
          onApproveToolCall={onApproveToolCall}
          attachments={attachments}
          onAttachmentsChange={onAttachmentsChange}
          isVoiceSupported={isVoiceSupported}
          voiceState={voiceState}
          onVoiceClick={onAgentVoiceClick}
          planMode={planMode}
          onPlanModeChange={onPlanModeChange}
          liteAgentMode={liteAgentMode}
          workspaceFiles={files}
          onEditUserMessage={onEditAgentUserMessage}
          readingId={readingId}
          onReadAloud={onReadAloud}
          access={access}
          folderName={workspaceRoot?.split(/[\\/]/).filter(Boolean).pop()}
          onAccessChange={onAccessChange}
          onAllowEdits={onAllowEdits}
                />
  );

  // Files + editor (+ its terminal/problems panel) — the Editor view.
  const codeView = (
                <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left — File Explorer OR Global Search (mutually exclusive in
            the explorer column). Search panel takes over when ⌘⇧F is
            active; closing it (Esc / ✕) restores the explorer. */}
        {panes.files !== null && (
          <>
            <div
              className="flex min-h-0 flex-col overflow-hidden border-e border-[var(--m-border-subtle)]"
              style={{ width: panes.files ?? 0, flexShrink: 0 }}
            >
              {showWorkflowPanel && workspaceRoot ? (
                <ErrorBoundary key="WorkflowPanel" fill>
                  <WorkflowPanel
                    workspaceRoot={workspaceRoot}
                    files={files}
                    messages={messages}
                    isRunning={isRunning}
                    onRunAgentPrompt={onRunAgentPrompt}
                    onSelectFile={onSelectFile}
                    onClose={() => setShowWorkflowPanel(false)}
                  />
                </ErrorBoundary>
              ) : showGitPanel && workspaceRoot ? (
                <ErrorBoundary key="GitPanel" fill>
                  <GitPanel
                    key={workspaceRoot}
                    workspaceRoot={workspaceRoot}
                    provider={provider as AIProvider}
                    model={model}
                    onClose={() => setShowGitPanel(false)}
                  />
                </ErrorBoundary>
              ) : globalSearchOpen ? (
                <ErrorBoundary key="GlobalSearchPanel" fill>
                  <GlobalSearchPanel
                    workspaceRoot={workspaceRoot}
                    onClose={() => setGlobalSearchOpen(false)}
                    onSelectMatch={handleSelectMatch}
                  />
                </ErrorBoundary>
              ) : (
                <>
                  {/* The tree shrinks to make room for the Outline below it */}
                  <div className="min-h-0 flex-1 overflow-hidden">
                    <ErrorBoundary fill resetKey={files}>
                      <FileExplorer
                        files={files}
                        workspaceRoot={workspaceRoot}
                        selectedFilePath={selectedFilePath}
                        onSelectFile={onSelectFile}
                        onRefreshFiles={onRefreshFiles}
                        onOpenFolder={onOpenFolder}
                      />
                    </ErrorBoundary>
                  </div>
                  {/* Symbol Outline — shown only when a code file is active */}
                  {selectedFilePath && fileContent && (
                    <div className="flex max-h-[45%] shrink-0 flex-col border-t border-[var(--m-border-subtle)]">
                      <button
                        type="button"
                        onClick={() => setShowOutline((v) => !v)}
                        aria-expanded={showOutline}
                        className="flex min-h-7 w-full shrink-0 items-center gap-1.5 px-3 py-1.5 text-caption font-medium text-[var(--m-text-faint)] transition-colors duration-150 hover:text-[var(--m-text)]"
                      >
                        <Icon name="caret-down" className={`h-3 w-3 transition-transform duration-150 ${showOutline ? "" : "-rotate-90 rtl:rotate-90"}`} />
                        {t("panels.workspace.outline")}
                      </button>
                      {showOutline && (
                        <ErrorBoundary resetKey={fileContent}>
                          <SymbolOutline
                            content={fileContent}
                            filePath={selectedFilePath}
                            onJumpToLine={(line) => {
                              if (onJumpToLine) {
                                onJumpToLine(selectedFilePath, line);
                              } else {
                                // Fallback: use the pendingJump mechanism directly
                                jumpTokenRef.current += 1;
                                setPendingJump({ path: selectedFilePath, line, col: 1, token: jumpTokenRef.current });
                              }
                            }}
                          />
                        </ErrorBoundary>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
            {/* Drag handle 1 — between Explorer and Editor */}
            <Splitter
              label={t("access.resizeFiles")}
              value={panes.files ?? explorerWidth}
              min={FILES_MIN}
              max={explorerMaxRef.current}
              onChange={setExplorerWidth}
              onMouseDown={startExplorerDrag}
            />
          </>
        )}

        {/* Middle — Editor (always shown, flexes to fill) */}
        <div className="min-h-0 min-w-0 flex-1">
          <ErrorBoundary fill resetKey={selectedFilePath}>
            <EditorPanel
              workspaceRoot={workspaceRoot}
              selectedFilePath={selectedFilePath}
              fileContent={fileContent}
              fileError={fileError ?? null}
              isFileLoading={isFileLoading}
              isFileDirty={isFileDirty}
              terminalOutput={liveTerminalOutput ?? terminalOutput}
              showTerminal={showTerminal}
              onToggleTerminal={() => {
                setEditorBottomTab("terminal");
                setShowTerminal((v) => !v);
              }}
              bottomTab={editorBottomTab}
              onBottomTabChange={setEditorBottomTab}
              mainContent={
                showDiff ? <DiffPanel checkpoints={checkpoints} workspaceRoot={workspaceRoot} onClose={closeChanges} /> : undefined
              }
              problems={lspProblems}
              onProblemSelect={handleProblemSelect}
              onEditorScroll={onEditorScroll}
              onFileContentChange={onFileContentChange}
              onSaveFile={onSaveFile}
              onCloseFile={onCloseFile}
              openTabs={openTabs}
              activeTabIndex={activeTabIndex}
              fileBuffers={fileBuffers}
              onApplyWorkspaceEdit={onApplyWorkspaceEdit}
              inlineCompletions={inlineCompletions}
              onSelectTab={onSelectTab}
              onCloseTab={onCloseTab}
              onReorderTabs={onReorderTabs}
              shortcuts={shortcuts}
              promptTemplates={promptTemplates}
              mcpServers={mcpServers}
              onSaveShortcuts={onSaveShortcuts}
              onSaveTemplates={onSaveTemplates}
              onSaveMCPServers={onSaveMCPServers}
              voiceDiagnostics={{
                isVoiceSupported,
                voiceState,
                wakeEnabled,
                speechEnabled,
                sttProvider,
                ttsProvider,
                isSpeakingNow,
                voiceError,
                lastHeard,
              }}
              onToggleChat={chatDocked ? undefined : showChat}
              onCommandPalette={onOpenCommandPalette}
              findOpen={findOpen}
              replaceVisible={replaceVisible}
              onCloseFind={() => { setFindOpen(false); setReplaceVisible(false); }}
              onToggleReplace={() => setReplaceVisible((v) => !v)}
              findActionsRef={findActionsRef}
              editorActionsRef={editorActionsRef}
              provider={provider as import("@/types").AIProvider}
              model={model}
              onOpenPreview={onOpenPreviewTab}
              siteEntry={findSiteEntry(files)}
              onPreviewSite={onPreviewSite}
            />
          </ErrorBoundary>
        </div>

                </div>
  );

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-[var(--m-bg)]">
      {/* Header — the single top bar for the agent workspace */}
      <div className="flex h-12 shrink-0 items-center gap-1.5 border-b border-[var(--m-border-subtle)] bg-[var(--m-bg)] px-3">
        {!sidebarOpen && (
          <IconButton icon="sidebar-simple" size="md" label={t("sidebar.openSidebar")} onClick={onOpenSidebar} iconClassName="rtl:-scale-x-100" />
        )}

        {/* Workspace — click to change folder */}
        <button
          type="button"
          onClick={onOpenFolder}
          title={workspaceRoot ? `${t("agent.changeFolder")} · ${workspaceRoot}` : t("agent.changeFolder")}
          className="flex h-8 min-w-0 items-center gap-2 rounded-md px-2 text-row font-semibold text-[var(--m-text)] transition-colors duration-150 hover:bg-[var(--m-surface-2)]"
        >
          <Icon name="folder" className="text-[var(--m-text-muted)]" />
          <span className="truncate">{workspaceRoot?.split(/[\\/]/).filter(Boolean).pop() ?? t("agent.noFolder")}</span>
        </button>

        <div className="flex-1" />

        {/* Editor, changes, terminal */}
        <IconButton
          icon="file-code"
          size="md"
          label={t("agent.files")}
          pressed={filesTabUp}
          onClick={() => {
            if (filesTabUp) setDrawerOpen(false);
            // Files means the file tree, not whichever panel last took the column.
            else showColumn("files");
          }}
        />
        <button
          type="button"
          aria-pressed={changesUp}
          aria-label={checkpoints.length > 0 ? `${t("agent.changes")} (${checkpoints.length})` : t("agent.changes")}
          title={t("agent.changes")}
          onClick={toggleChanges}
          className="icon-button h-8 min-w-8 gap-1 px-1.5"
        >
          <Icon name="git-diff" />
          {checkpoints.length > 0 && <span className="text-caption font-medium">{checkpoints.length}</span>}
        </button>
        <IconButton
          icon="terminal-window"
          size="md"
          label={t("agent.terminal")}
          title={[t("agent.terminal"), keys("toggle-terminal")].filter(Boolean).join(" · ")}
          pressed={terminalPanelUp}
          onClick={toggleTerminalView}
        />

        {/* Chat first: the side panel on or off. */}
        {chatFirst && (
          <IconButton
            icon="sidebar-simple"
            size="md"
            label={t(drawerOpen ? "agentLayout.hidePanel" : "agentLayout.showPanel")}
            pressed={drawerOpen}
            onClick={() => setDrawerOpen((v) => !v)}
            iconClassName="-scale-x-100 rtl:scale-x-100"
          />
        )}

        {/* Hybrid: chat docked beside the editor, or editor only */}
        {!chatFirst && codeMode && (
          <IconButton
            icon="square-split-horizontal"
            size="md"
            label={chatDocked ? t("agent.layoutFull") : t("agent.layoutHybrid")}
            pressed={chatDocked}
            onClick={() => (chatDocked ? setEditorLayout("full") : showChat())}
          />
        )}

        <div className="mx-1 h-5 w-px shrink-0 bg-[var(--m-border-subtle)]" />

        {memoryLineCount > 0 && (
          <div ref={memoryRef}>
            <button
              type="button"
              onClick={() => setMemoryOpen((v) => !v)}
              title={t("panels.workspace.memoryButton")}
              aria-label={`${t("panels.workspace.memoryButton")} (${memoryLineCount})`}
              aria-expanded={memoryOpen}
              className="icon-button h-8 min-w-8 gap-1 px-1.5"
            >
              <Icon name="bookmark-simple" />
              <span className="text-caption font-medium">{memoryLineCount}</span>
            </button>

            {memoryOpen && (
              <MemoryPopover
                anchor={memoryRef.current}
                scopes={memoryScopes}
                onClear={async (scope) => {
                  setMemoryOpen(false);
                  await forgetWithUndo(scope ? [scope] : ["global", "project", "conversation"], null, { workspaceRoot, conversationId })
                    .catch(() => showNotice({ tone: "error", text: t("undo.notDeleted") }));
                }}
              />
            )}
          </div>
        )}

        {onToggleBrowser && getBrowserBridge() && (
          <IconButton icon="globe" size="md" label={t("browser.open")} pressed={!!browserOpen} onClick={onToggleBrowser} />
        )}

        {/* View menu — top-right kebab */}
        <div ref={viewMenuRef}>
          <div ref={tasksRef}>
          <IconButton
            icon="dots-three"
            size="md"
            label={t("agent.more")}
            aria-haspopup="menu"
            aria-expanded={viewMenuOpen}
            onClick={() => setViewMenuOpen((v) => !v)}
          />
          {viewMenuOpen && (
            <ViewMenu
              anchor={viewMenuRef.current}
              onClose={() => setViewMenuOpen(false)}
              items={[
                {
                  key: "preview",
                  label: t("agent.menuPreview"),
                  icon: "app-window",
                  onClick: () => {
                    // Open the active file in the external browser via file://
                    // for previewable kinds (HTML, Markdown, common image formats,
                    // SVG). Browsers handle .md inconsistently but at least the
                    // user sees something. Anything else is a silent no-op.
                    const tab = activeTabIndex >= 0 ? openTabs[activeTabIndex] : null;
                    if (tab?.kind !== "file") return;
                    const ext = tab.path.split(".").pop()?.toLowerCase();
                    const previewable = new Set([
                      "html",
                      "htm",
                      "md",
                      "mdx",
                      "png",
                      "jpg",
                      "jpeg",
                      "gif",
                      "webp",
                      "svg",
                      "ico",
                    ]);
                    if (!ext || !previewable.has(ext)) return;
                    if (!workspaceRoot?.trim()) return;
                    const abs = tab.path.startsWith("/") || /^[a-zA-Z]:/.test(tab.path)
                      ? tab.path
                      : `${workspaceRoot.replace(/\/+$/, "")}/${tab.path.replace(/^\/+/, "")}`;
                    const url = absolutePathToFileUrl(abs);
                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                    const el = (window as any).marvenElectron;
                    if (el?.openExternal) void el.openExternal(url, "default").catch(() => {});
                    else window.open(url, "_blank", "noopener,noreferrer");
                  },
                },
                {
                  key: "diff",
                  label: t("agent.changes") + (checkpoints.length > 0 ? ` (${checkpoints.length})` : ""),
                  icon: "git-diff",
                  onClick: toggleChanges,
                },
                {
                  key: "terminal",
                  label: t("agent.terminal"),
                  hint: keys("toggle-terminal"),
                  icon: "terminal-window",
                  onClick: toggleTerminalView,
                },
                {
                  key: "files",
                  label: t("agent.files"),
                  hint: keys("toggle-sidebar"),
                  icon: "file-code",
                  onClick: toggleExplorer,
                },
                {
                  key: "search",
                  label: t("agent.menuSearch"),
                  hint: keys("global-search"),
                  icon: "magnifying-glass",
                  onClick: () => {
                    setViewMenuOpen(false);
                    showColumn("search");
                  },
                },
                {
                  key: "git",
                  label: t("agent.menuGit"),
                  dividerBefore: true,
                  hint: keys("git-panel"),
                  icon: "git-branch",
                  disabled: !workspaceRoot,
                  onClick: () => toggleColumn("git"),
                },
                {
                  key: "workflow",
                  label: t("agent.menuWorkflow"),
                  icon: "tree-structure",
                  disabled: !workspaceRoot,
                  onClick: () => toggleColumn("workflow"),
                },
                {
                  key: "tasks",
                  label: t("agent.menuTasks"),
                  dividerBefore: true,
                  badge: isRunning,
                  icon: "timer",
                  onClick: () => {
                    setViewMenuOpen(false);
                    setTasksOpen(true);
                  },
                },
                {
                  key: "rest",
                  label: t("agent.menuRest"),
                  hint: "",
                  icon: "lightning",
                  onClick: () => {
                    setViewMenuOpen(false);
                    openRest();
                  },
                },
              ]}
            />
          )}
          {tasksOpen && (
            <BackgroundTasksPopover
              anchor={tasksRef.current}
              isRunning={isRunning}
              startedAt={agentRunStartedAtRef.current}
              onStop={() => {
                onStop();
                setTasksOpen(false);
              }}
            />
          )}
          </div>
        </div>
      </div>

      {/* The editor alone hides the conversation, and with it the approval card. */}
      {waitingApproval && codeMode && !chatDocked && (
        <ApprovalBar action={waitingApproval} onReview={showChat} />
      )}
      <div ref={setPanesEl} className="flex min-h-0 flex-1 overflow-hidden">
        {side ? (
          <>
            {/* Chat first — the conversation stays where it is when the panel opens */}
            {(!codeMode || panes.chat !== null) && <div className="min-h-0 min-w-0 flex-1">{agentPanel}</div>}
            {codeMode && panes.chat !== null && (
              <Splitter
                label={t("agentLayout.resizePanel")}
                value={side.panel}
                min={sideMinRef.current}
                max={chatMaxRef.current}
                growsTowardStart
                onChange={(next) => {
                  setPanelWidth(next);
                  localStorage.setItem("marven-agent-panel-width", String(next));
                }}
                onMouseDown={startChatDrag}
              />
            )}
            {codeMode && (
              <aside
                className={`flex min-h-0 min-w-0 flex-col ${panes.chat !== null ? "shrink-0 border-s border-[var(--m-border-subtle)]" : "flex-1"}`}
                style={panes.chat !== null ? { width: side.panel } : undefined}
              >
                {codeView}
              </aside>
            )}
          </>
        ) : codeMode ? (
          <>
            {/* Editor — takes the main space in both layouts */}
            <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">{codeView}</div>
            {panes.chat !== null && (
              <>
                <Splitter
                  label={t("agent.resizePanel")}
                  value={panes.chat}
                  min={CHAT_MIN}
                  max={chatMaxRef.current}
                  growsTowardStart
                  onChange={(next) => {
                    setChatWidth(next);
                    localStorage.setItem("marven-agent-chat-width", String(next));
                  }}
                  onMouseDown={startChatDrag}
                />
                {/* Agent chat — docked beside the editor */}
                <aside
                  className="flex min-h-0 flex-col border-s border-[var(--m-border-subtle)]"
                  style={{ width: panes.chat, flexShrink: 0 }}
                >
                  {agentPanel}
                </aside>
              </>
            )}
          </>
        ) : (
          <>
            {/* Conversation — the page */}
            <div className="min-h-0 min-w-0 flex-1">{agentPanel}</div>

          </>
        )}
      </div>

      {/* Quick Open modal */}
      {quickOpen && (
        <QuickOpenModal
          files={files}
          onOpen={(path) => { onSelectFile(path); openDrawer("code"); }}
          onClose={() => setQuickOpen(false)}
        />
      )}
    </div>
  );
}
