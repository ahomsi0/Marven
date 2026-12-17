"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import type { AIProvider, ApprovalScope, WorkspaceFile, AgentMessage, EditorTab, CustomShortcut, MCPServer, PromptTemplate, ImageAttachment, EditorProblem } from "@/types";
import type { VoiceState } from "@/hooks/useVoice";
import { AgentPanel } from "./AgentPanel";
import { EditorPanel } from "./EditorPanel";
import { DiffPanel } from "./DiffPanel";
import { FileExplorer } from "./FileExplorer";
import { GlobalSearchPanel } from "./GlobalSearchPanel";
import { GitPanel } from "./GitPanel";
import { WorkflowPanel } from "./WorkflowPanel";
import { WorkspaceLanding } from "./WorkspaceLanding";
import { WorkspaceAccessButton } from "./WorkspaceAccessButton";
import { DotsIcon, FolderIcon, GlobeIcon, SidebarIcon } from "./Icons";
import { getBrowserBridge } from "@/lib/inAppBrowser";
import { TerminalView } from "./TerminalView";
import { useTheme } from "@/lib/theme";
import { useT } from "@/lib/i18n";
import { findSiteEntry } from "@/lib/siteEntry";
import { SettingsModal } from "./SettingsModal";
import { QuickOpenModal } from "./QuickOpenModal";
import type { PaletteCommand } from "./CommandPalette";
import type { CodeEditorActions } from "./CodeEditor";
import { useEditorShortcuts } from "@/hooks/useEditorShortcuts";
import { SymbolOutline } from "./SymbolOutline";
import { lspClient } from "@/lib/editor/lspClient";
import { absolutePathToFileUrl } from "@/lib/fileUrl";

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
      className="fixed z-[60] overflow-hidden rounded-lg border border-[var(--m-border)] bg-[var(--m-bg)] shadow-2xl"
      style={{ right, top, width }}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between border-b border-[var(--m-border-subtle)] bg-[var(--m-surface)] px-3 py-2.5">
        <span className="text-[10px] font-medium uppercase tracking-widest text-[var(--m-text-muted)]">
          Background tasks
        </span>
      </div>
      <div className="divide-y divide-[var(--m-surface-2)]">
        {isRunning ? (
          <div className="flex items-center gap-2.5 px-3 py-2.5">
            <span className="relative flex h-2 w-2 shrink-0">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--m-accent)] opacity-60" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-[var(--m-accent)]" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-[12px] text-[var(--m-text)]">Agent run in progress</div>
              <div className="font-mono text-[10px] text-[var(--m-text-muted)]">{elapsedLabel}</div>
            </div>
            <button
              type="button"
              onClick={onStop}
              className="shrink-0 rounded-md border border-[var(--m-border)] px-2 py-0.5 text-[10px] text-[var(--m-text-muted)] transition-colors hover:border-red-400/40 hover:text-red-400"
            >
              Stop
            </button>
          </div>
        ) : (
          <p className="p-4 text-center text-[11px] text-[var(--m-text-faint)]">
            No active background tasks.
          </p>
        )}
      </div>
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
  const rect = anchor?.getBoundingClientRect();
  if (!rect) return null;
  const width = 340;
  // Left-align with the button; clamp so the right edge stays on-screen.
  const left = Math.min(window.innerWidth - width - 8, Math.max(8, rect.left));
  const top = rect.bottom + 6;

  const sections = [
    { key: "global", label: "Global", entries: scopes.global },
    { key: "project", label: "Project", entries: scopes.project },
    { key: "conversation", label: "Conversation", entries: scopes.conversation },
  ] as const;
  const visibleSections = sections.filter((section) => section.entries.length > 0);

  return (
    <div
      className="fixed z-[60] overflow-hidden rounded-lg border border-[var(--m-border)] bg-[var(--m-bg)] shadow-2xl"
      style={{ left, top, width }}
    >
      <div className="flex items-center justify-between border-b border-[var(--m-border-subtle)] bg-[var(--m-surface)] px-3 py-2.5">
        <span className="text-[10px] font-medium uppercase tracking-widest text-[var(--m-text-muted)]">
          Agent Memory
        </span>
        <button
          type="button"
          onClick={() => onClear()}
          className="rounded px-1.5 py-0.5 text-[10px] text-[var(--m-text-muted)] transition-colors hover:bg-red-500/10 hover:text-red-400"
        >
          Clear all
        </button>
      </div>
      <div className="max-h-72 overflow-y-auto divide-y divide-[var(--m-surface-2)]">
        {visibleSections.length === 0 ? (
          <p className="p-4 text-center text-[11px] text-[var(--m-text-faint)]">No memories yet.</p>
        ) : (
          visibleSections.map((section) => (
            <div key={section.key} className="px-3 py-2.5">
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="text-[9px] uppercase tracking-wider text-[var(--m-text-faint)]">
                  {section.label}
                </div>
                <button
                  type="button"
                  onClick={() => onClear(section.key)}
                  className="rounded px-1.5 py-0.5 text-[9px] text-[var(--m-text-faint)] transition-colors hover:bg-red-500/10 hover:text-red-400"
                >
                  Clear
                </button>
              </div>
              <div className="space-y-2">
                {section.entries.map((entry, i) => (
                  <div key={`${section.key}-${i}`} className="text-[12px] leading-relaxed text-[var(--m-text)] break-words">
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
  icon: React.ReactNode;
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
      className="fixed z-[60] rounded-xl border border-[var(--m-border)] bg-[var(--m-surface-2)] p-1.5 shadow-2xl"
      style={{ ...position, top, width }}
      onClick={(e) => e.stopPropagation()}
    >
      {items.map((it) => (
        <div key={it.key}>
          {it.dividerBefore && <div className="mx-2.5 my-1 h-px bg-[var(--m-border)]" />}
          <button
            type="button"
            role="menuitem"
            disabled={it.disabled}
            onClick={() => { it.onClick(); onClose(); }}
            className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-[7px] text-start text-[13px] text-[var(--m-text)] transition-colors hover:bg-[var(--m-surface-3)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <span className="relative flex h-4 w-4 shrink-0 items-center justify-center text-[var(--m-text-muted)] [&_svg]:h-3.5 [&_svg]:w-3.5">
              {it.icon}
              {it.badge && <span className="absolute -end-0.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-[#5b9cf6]" />}
            </span>
            <span className="flex-1">{it.label}</span>
            {it.hint && <span dir="ltr" className="font-mono text-[11px] text-[var(--m-text-muted)]">{it.hint}</span>}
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
  onSend: (opts?: { mentions?: import("@/types").Mention[] }) => void;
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
  appVersion?: string;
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
  onSaveShortcuts: (shortcuts: CustomShortcut[]) => void;
  onSaveTemplates: (templates: PromptTemplate[]) => void;
  onSaveMCPServers: (servers: MCPServer[]) => void;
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
  onRunAgentPrompt?: (prompt: string) => void;
  workspaceTrusted?: boolean;
  onWorkspaceTrustChange?: (trusted: boolean) => void;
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
  appVersion,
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
  onRunAgentPrompt,
  workspaceTrusted = false,
  onWorkspaceTrustChange,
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
      return;
    }
    if (!drawerOpen) openDrawer("code");
    setEditorBottomTab("terminal");
    setShowTerminal(true);
  }
  const toggleTerminalShortcut = toggleTerminalView;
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
    return Math.min(500, Math.max(180, Number(localStorage.getItem("marven-explorer-width") ?? 240) || 240));
  });
  const isExplorerDragging = useRef(false);
  const explorerDragStartX = useRef(0);
  const explorerDragStartWidth = useRef(0);

  useEffect(() => {
    function onMouseMove(e: MouseEvent) {
      if (!isExplorerDragging.current) return;
      const delta = e.clientX - explorerDragStartX.current;
      const next = Math.min(500, Math.max(180, explorerDragStartWidth.current + delta));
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
    explorerDragStartWidth.current = explorerWidth;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
  }

  // ── Chat column drag (Hybrid editor layout) ───────────────────────────────
  const [chatWidth, setChatWidth] = useState(() => {
    if (typeof window === "undefined") return 400;
    return Math.min(640, Math.max(320, Number(localStorage.getItem("marven-agent-chat-width") ?? 400) || 400));
  });
  const isChatDragging = useRef(false);
  const chatDragStartX = useRef(0);
  const chatDragStartWidth = useRef(0);

  useEffect(() => {
    function onMouseMove(e: MouseEvent) {
      if (!isChatDragging.current) return;
      const rtl = document.documentElement.dir === "rtl";
      const delta = rtl ? e.clientX - chatDragStartX.current : chatDragStartX.current - e.clientX;
      setChatWidth(Math.min(640, Math.max(320, chatDragStartWidth.current + delta)));
    }
    function onMouseUp() {
      if (!isChatDragging.current) return;
      isChatDragging.current = false;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      localStorage.setItem("marven-agent-chat-width", String(chatWidth));
    }
    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("mouseup", onMouseUp);
    return () => {
      document.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("mouseup", onMouseUp);
    };
  }, [chatWidth]);

  function startChatDrag(e: React.MouseEvent) {
    e.preventDefault();
    isChatDragging.current = true;
    chatDragStartX.current = e.clientX;
    chatDragStartWidth.current = chatWidth;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
  }

  // Open the workspace panel when a file gets opened — by you or by the agent —
  // but not for the file restored on first render.
  const lastSelectedRef = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (lastSelectedRef.current !== undefined && selectedFilePath && selectedFilePath !== lastSelectedRef.current) {
      // Opening the editor on its own (e.g. the agent opened a file) shouldn't
      // hide the conversation, so it opens in Hybrid for this time.
      if (!codeMode && editorLayout === "full") setEditorLayoutState("hybrid");
      openDrawer("code");
    }
    lastSelectedRef.current = selectedFilePath ?? null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedFilePath]);

  // ── Keyboard shortcuts ────────────────────────────────────────────────────
  useEditorShortcuts({
    onSave: onSaveFile,
    onCloseTab: () => onCloseTab(activeTabIndex),
    onToggleExplorer: () => { setShowExplorer((v) => !v); openDrawer("code"); },
    onToggleTerminal: toggleTerminalShortcut,
    // The chat is always visible now; this shortcut toggles the workspace panel.
    onToggleChat: () => setDrawerOpen((v) => !v),
    onQuickOpen: () => setQuickOpen(true),
    onOpenSettings: () => onOpenSettings?.(),
    onFind: () => {
      setFindOpen(true);
      setReplaceVisible(false);
      // If already open, refocus the search input + select its text. Schedule
      // after state updates flush so the EditorPanel's ref is hooked up.
      requestAnimationFrame(() => findActionsRef.current?.focus());
    },
    onFindAndReplace: () => {
      setFindOpen(true);
      setReplaceVisible(true);
      requestAnimationFrame(() => findActionsRef.current?.focus());
    },
    onFindNext: () => findActionsRef.current?.next(),
    onFindPrev: () => findActionsRef.current?.prev(),
    onInlineEdit: () => findActionsRef.current?.triggerInlineEdit(),
    onGlobalSearch: () => {
      // Toggle the panel. Also force the explorer column visible when opening
      // so the panel has somewhere to render.
      setGlobalSearchOpen((v) => {
        const next = !v;
        if (next) { setShowExplorer(true); openDrawer("code"); }
        return next;
      });
    },
    onGitPanel: () => {
      setShowGitPanel((v) => {
        const next = !v;
        if (next) { setShowExplorer(true); openDrawer("code"); }
        return next;
      });
    },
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
  const W = isWindows;
  const revealPanel = (setter: React.Dispatch<React.SetStateAction<boolean>>) =>
    setter((v) => {
      const next = !v;
      if (next) { setShowExplorer(true); openDrawer("code"); }
      return next;
    });
  const paletteCommands: PaletteCommand[] = [
    { id: "save-file", label: t("palette.agent.saveFile"), keybinding: W ? "Ctrl+S" : "⌘S", action: onSaveFile },
    { id: "close-tab", label: t("palette.agent.closeTab"), keybinding: W ? "Ctrl+W" : "⌘W", action: () => onCloseTab(activeTabIndex) },
    { id: "toggle-explorer", label: t("palette.agent.toggleExplorer"), keybinding: W ? "Ctrl+B" : "⌘B", action: () => setShowExplorer((v) => !v) },
    { id: "toggle-terminal", label: t("palette.agent.toggleTerminal"), keybinding: W ? "Ctrl+`" : "⌃`", action: toggleTerminalShortcut },
    { id: "problems", label: t("palette.agent.problems"), action: () => {
      setEditorBottomTab("problems");
      setShowTerminal(true);
    } },
    { id: "rename-symbol", label: t("palette.agent.renameSymbol"), keybinding: "F2", action: () => void editorActionsRef.current?.renameSymbol?.() },
    { id: "toggle-workspace-panel", label: t("palette.agent.toggleWorkspacePanel"), keybinding: W ? "Ctrl+Alt+I" : "⌃⌘I", action: () => setDrawerOpen((v) => !v) },
    { id: "quick-open", label: t("palette.agent.quickOpen"), keybinding: W ? "Ctrl+P" : "⌘P", action: () => setQuickOpen(true) },
    { id: "find", label: t("palette.agent.find"), keybinding: W ? "Ctrl+F" : "⌘F", action: () => { setFindOpen(true); setReplaceVisible(false); requestAnimationFrame(() => findActionsRef.current?.focus()); } },
    { id: "find-replace", label: t("palette.agent.findReplace"), keybinding: W ? "Ctrl+Alt+F" : "⌘⌥F", action: () => { setFindOpen(true); setReplaceVisible(true); requestAnimationFrame(() => findActionsRef.current?.focus()); } },
    { id: "search-files", label: t("palette.agent.searchFiles"), keybinding: W ? "Ctrl+Shift+F" : "⇧⌘F", action: () => { setGlobalSearchOpen(true); setShowExplorer(true); } },
    { id: "inline-edit", label: t("palette.agent.inlineEdit"), keybinding: W ? "Ctrl+K" : "⌘K", action: () => findActionsRef.current?.triggerInlineEdit() },
    { id: "vcs-panel", label: t("palette.agent.gitPanel"), keybinding: W ? "Alt+G" : "⌥G", action: () => revealPanel(setShowGitPanel) },
    { id: "workflow", label: t("palette.agent.workflow"), action: () => revealPanel(setShowWorkflowPanel) },
    { id: "open-folder", label: t("palette.agent.openFolder"), action: onOpenFolder },
    { id: "toggle-diff", label: t("palette.agent.toggleDiff"), action: () => openDrawer(drawerOpen && showDiff ? "code" : "diff") },
    { id: "new-rest-request", label: t("palette.agent.newRestRequest"), action: () => onOpenRestTab?.() },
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
        version={appVersion}
        onOpenFolder={onOpenFolder}
        onSelectRecent={(p) => onSelectRecent?.(p)}
        onOpenSettings={() => onOpenSettings?.()}
      />
    );
  }

  const agentPanel = (
    <AgentPanel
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
                />
  );

  // Files + editor (+ its terminal/problems panel) — the Editor view.
  const codeView = (
                <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left — File Explorer OR Global Search (mutually exclusive in
            the explorer column). Search panel takes over when ⌘⇧F is
            active; closing it (Esc / ✕) restores the explorer. */}
        {showExplorer && (
          <>
            <div
              className="flex min-h-0 flex-col overflow-hidden border-r border-[var(--m-border)]"
              style={{ width: explorerWidth, minWidth: explorerWidth, flexShrink: 0 }}
            >
              {showWorkflowPanel && workspaceRoot ? (
                <WorkflowPanel
                  workspaceRoot={workspaceRoot}
                  files={files}
                  messages={messages}
                  isRunning={isRunning}
                  planMode={planMode}
                  onPlanModeChange={onPlanModeChange}
                  onRunAgentPrompt={onRunAgentPrompt}
                  onSelectFile={onSelectFile}
                  onClose={() => setShowWorkflowPanel(false)}
                />
              ) : showGitPanel && workspaceRoot ? (
                <GitPanel
                  workspaceRoot={workspaceRoot}
                  provider={provider as AIProvider}
                  model={model}
                  onClose={() => setShowGitPanel(false)}
                />
              ) : globalSearchOpen ? (
                <GlobalSearchPanel
                  workspaceRoot={workspaceRoot}
                  onClose={() => setGlobalSearchOpen(false)}
                  onSelectMatch={handleSelectMatch}
                />
              ) : (
                <>
                  {/* The tree shrinks to make room for the Outline below it */}
                  <div className="min-h-0 flex-1 overflow-hidden">
                    <FileExplorer
                      files={files}
                      workspaceRoot={workspaceRoot}
                      selectedFilePath={selectedFilePath}
                      onSelectFile={onSelectFile}
                      onRefreshFiles={onRefreshFiles}
                      onOpenFolder={onOpenFolder}
                    />
                  </div>
                  {/* Symbol Outline — shown only when a code file is active */}
                  {selectedFilePath && fileContent && (
                    <div className="border-t border-[var(--m-border-subtle)] shrink-0">
                      <button
                        type="button"
                        onClick={() => setShowOutline((v) => !v)}
                        className="flex w-full items-center gap-1.5 px-3 py-1.5 text-[10px] uppercase tracking-wider text-[var(--m-text-faint)] hover:text-[var(--m-text-muted)]"
                      >
                        <svg
                          className={`h-2.5 w-2.5 transition-transform ${showOutline ? "" : "-rotate-90"}`}
                          fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"
                        >
                          <path strokeLinecap="round" strokeLinejoin="round" d="m19 9-7 7-7-7" />
                        </svg>
                        Outline
                      </button>
                      {showOutline && (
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
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
            {/* Drag handle 1 — between Explorer and Editor */}
            <div
              onMouseDown={startExplorerDrag}
              className="group relative z-10 -ml-px w-1 cursor-col-resize bg-transparent hover:bg-[#d19a66]/40 active:bg-[#d19a66]/60 transition-colors"
              title="Drag to resize"
            >
              <div className="absolute inset-y-0 left-0 right-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                <div className="h-8 w-0.5 rounded-full bg-[#d19a66]/60" />
              </div>
            </div>
          </>
        )}

        {/* Middle — Editor (always shown, flexes to fill) */}
        <div className="min-h-0 min-w-0 flex-1">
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
              showDiff ? <DiffPanel checkpoints={checkpoints} workspaceRoot={workspaceRoot} onClose={() => setDrawerView("code")} /> : undefined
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
            onToggleChat={editorLayout === "full" ? () => setEditorLayout("hybrid") : undefined}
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
        </div>

                </div>
  );

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-[var(--m-bg)]">
      {/* Header — the single top bar for the agent workspace */}
      <div className="flex h-12 shrink-0 items-center gap-1.5 border-b border-[var(--m-border-subtle)] bg-[var(--m-bg)] px-3">
        {!sidebarOpen && (
          <button
            type="button"
            onClick={onOpenSidebar}
            aria-label={t("sidebar.openSidebar")}
            title={t("sidebar.openSidebar")}
            className="shrink-0 rounded-md p-1.5 text-[var(--m-text-muted)] transition-colors hover:bg-[var(--m-surface-2)] hover:text-[var(--m-text)]"
          >
            <SidebarIcon className="h-[18px] w-[18px] rtl:-scale-x-100" />
          </button>
        )}

        {/* Workspace — click to change folder */}
        <button
          type="button"
          onClick={onOpenFolder}
          title={workspaceRoot ? `${t("agent.changeFolder")} · ${workspaceRoot}` : t("agent.changeFolder")}
          className="flex min-w-0 items-center gap-2 rounded-lg px-2 py-1 text-[14px] font-medium text-[var(--m-text)] transition-colors hover:bg-[var(--m-surface-2)]"
        >
          <FolderIcon className="h-4 w-4 text-[var(--m-accent)]" />
          <span className="truncate">{workspaceRoot?.split(/[\\/]/).filter(Boolean).pop() ?? t("agent.noFolder")}</span>
        </button>

        <div className="flex-1" />

        {/* Workspace panel — editor, changes, terminal — as underline tabs */}
        <div role="tablist" className="flex translate-y-px items-stretch self-stretch">
        <button
          type="button"
          aria-pressed={drawerOpen && drawerView === "code" && showExplorer && !showGitPanel && !showWorkflowPanel && !globalSearchOpen}
          onClick={() => {
            if (drawerOpen && drawerView === "code" && showExplorer && !showGitPanel && !showWorkflowPanel && !globalSearchOpen) setDrawerOpen(false);
            else {
              // Files means the file tree, not whichever panel last took the column.
              setShowGitPanel(false);
              setShowWorkflowPanel(false);
              setGlobalSearchOpen(false);
              setShowExplorer(true);
              openDrawer("code");
            }
          }}
          className={`flex h-full items-center gap-1.5 border-b-2 px-2.5 text-[12px] font-medium transition-colors ${drawerOpen && drawerView === "code" && showExplorer && !showGitPanel && !showWorkflowPanel && !globalSearchOpen ? "border-[var(--m-accent)] text-[var(--m-text)]" : "border-transparent text-[var(--m-text-muted)] hover:text-[var(--m-text)]"}`}
        >
          <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24" aria-hidden>
            <path d="M14 3H6.5A1.5 1.5 0 0 0 5 4.5v15A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V8z" />
            <path d="M14 3v5h5M10 12.5 8 14.5l2 2M14 12.5l2 2-2 2" />
          </svg>
          {t("agent.files")}
        </button>
        <button
          type="button"
          aria-pressed={drawerOpen && showDiff}
          onClick={() => openDrawer(drawerOpen && showDiff ? "code" : "diff")}
          className={`flex h-full items-center gap-1.5 border-b-2 px-2.5 text-[12px] font-medium transition-colors ${drawerOpen && showDiff ? "border-[var(--m-accent)] text-[var(--m-text)]" : "border-transparent text-[var(--m-text-muted)] hover:text-[var(--m-text)]"}`}
        >
          <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24" aria-hidden>
            <path d="M12 3v12M6 9h12M6 21h12" />
          </svg>
          {t("agent.changes")}
          {checkpoints.length > 0 && (
            <span className="rounded-sm bg-[var(--m-accent-soft)] px-1.5 text-[10px] font-medium text-[var(--m-accent)]">{checkpoints.length}</span>
          )}
        </button>
        <button
          type="button"
          aria-pressed={terminalPanelUp}
          onClick={toggleTerminalView}
          className={`flex h-full items-center gap-1.5 border-b-2 px-2.5 text-[12px] font-medium transition-colors ${terminalPanelUp ? "border-[var(--m-accent)] text-[var(--m-text)]" : "border-transparent text-[var(--m-text-muted)] hover:text-[var(--m-text)]"}`}
        >
          <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24" aria-hidden>
            <path d="m5 8 4 4-4 4M12 16h7" />
          </svg>
          {t("agent.terminal")}
        </button>
        </div>

        {/* Editor layout toggle — chat docked beside the editor (Hybrid) or editor only (Full) */}
        {codeMode && (
          <button
            type="button"
            onClick={() => setEditorLayout(editorLayout === "hybrid" ? "full" : "hybrid")}
            aria-pressed={editorLayout === "hybrid"}
            title={editorLayout === "hybrid" ? t("agent.layoutFull") : t("agent.layoutHybrid")}
            aria-label={editorLayout === "hybrid" ? t("agent.layoutFull") : t("agent.layoutHybrid")}
            className={`ms-1 flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-[var(--m-surface-2)] ${
              editorLayout === "hybrid" ? "text-[var(--m-text)]" : "text-[var(--m-text-faint)] hover:text-[var(--m-text)]"
            }`}
          >
            <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinejoin="round" viewBox="0 0 24 24" aria-hidden>
              <path d="M4 5h16v14H4zM15 5v14" />
              {editorLayout === "hybrid" && <path d="M15 5h5v14h-5z" fill="currentColor" fillOpacity={0.35} stroke="none" />}
            </svg>
          </button>
        )}

        <div className="mx-1 h-5 w-px bg-[var(--m-border)]" />

        {/* Folder access — always visible; click explains it and switches it */}
        {workspaceRoot && (
          <WorkspaceAccessButton
            trusted={!!workspaceTrusted}
            onChange={(next) => onWorkspaceTrustChange?.(next)}
          />
        )}

        {memoryLineCount > 0 && (
          <div ref={memoryRef}>
            <button
              type="button"
              onClick={() => setMemoryOpen((v) => !v)}
              title="Agent memory"
              className={`flex items-center gap-1 rounded border px-2 py-1 text-[10px] transition-colors ${
                memoryOpen
                  ? "border-[#d19a66]/40 bg-[#d19a66]/10 text-[#d19a66]"
                  : "border-[var(--m-border)] bg-[var(--m-surface-2)] text-[var(--m-text-muted)] hover:border-[var(--m-text-faint)] hover:text-[var(--m-text)]"
              }`}
            >
              {/* Three connected nodes — echoes the Marven logo's Y-shape */}
              <svg className="h-3 w-3" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinecap="round">
                <line x1="2.5" y1="3" x2="6" y2="6" />
                <line x1="9.5" y1="3" x2="6" y2="6" />
                <line x1="6" y1="6" x2="6" y2="10" />
                <circle cx="2.5" cy="3" r="1.4" fill="currentColor" />
                <circle cx="9.5" cy="3" r="1.4" fill="currentColor" />
                <circle cx="6" cy="10" r="1.4" fill="currentColor" />
                <circle cx="6" cy="6" r="1.4" fill="currentColor" />
              </svg>
              <span>{memoryLineCount}</span>
            </button>

            {memoryOpen && (
              <MemoryPopover
                anchor={memoryRef.current}
                scopes={memoryScopes}
                onClear={async (scope) => {
                  await fetch("/api/memory", {
                    method: "DELETE",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ scope, workspaceRoot, conversationId }),
                  });
                  if (scope) {
                    setMemoryScopes((prev) => ({ ...prev, [scope]: [] }));
                  } else {
                    setMemoryScopes({ global: [], project: [], conversation: [] });
                  }
                  setMemoryOpen(false);
                }}
              />
            )}
          </div>
        )}

        {onToggleBrowser && getBrowserBridge() && (
          <button
            type="button"
            onClick={onToggleBrowser}
            aria-pressed={!!browserOpen}
            aria-label={t("browser.open")}
            title={t("browser.open")}
            className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${
              browserOpen ? "bg-[var(--m-surface-3)] text-[var(--m-text)]" : "text-[var(--m-text-muted)] hover:bg-[var(--m-surface-2)] hover:text-[var(--m-text)]"
            }`}
          >
            <GlobeIcon className="h-[18px] w-[18px]" />
          </button>
        )}

        {/* View menu — top-right kebab */}
        <div ref={viewMenuRef}>
          <div ref={tasksRef}>
          <button
            type="button"
            onClick={() => setViewMenuOpen((v) => !v)}
            aria-label={t("agent.more")}
            aria-haspopup="menu"
            aria-expanded={viewMenuOpen}
            title={t("agent.more")}
            className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${
              viewMenuOpen ? "bg-[var(--m-surface-3)] text-[var(--m-text)]" : "text-[var(--m-text-muted)] hover:bg-[var(--m-surface-2)] hover:text-[var(--m-text)]"
            }`}
          >
            <DotsIcon className="h-4 w-4" />
          </button>
          {viewMenuOpen && (
            <ViewMenu
              anchor={viewMenuRef.current}
              onClose={() => setViewMenuOpen(false)}
              items={[
                {
                  key: "preview",
                  label: t("agent.menuPreview"),
                  icon: (
                    <svg className="h-2.5 w-2.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                      <polygon points="6 4 20 12 6 20 6 4" />
                    </svg>
                  ),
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
                  hint: W ? "Ctrl+Shift+D" : "⇧⌘D",
                  icon: (
                    <svg className="h-2.5 w-2.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                      <rect x="3" y="4" width="7" height="16" rx="1" />
                      <rect x="14" y="4" width="7" height="16" rx="1" />
                    </svg>
                  ),
                  onClick: () => openDrawer(drawerOpen && showDiff ? "code" : "diff"),
                },
                {
                  key: "terminal",
                  label: t("agent.terminal"),
                  hint: W ? "Ctrl+`" : "⌃`",
                  icon: (
                    <svg className="h-2.5 w-2.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M5 8l4 4-4 4M11 16h7" />
                    </svg>
                  ),
                  onClick: toggleTerminalView,
                },
                {
                  key: "files",
                  label: t("agent.files"),
                  hint: W ? "Ctrl+B" : "⌘B",
                  icon: (
                    <svg className="h-2.5 w-2.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 12.75V12A2.25 2.25 0 014.5 9.75h15A2.25 2.25 0 0121.75 12v.75m-8.69-6.44l-2.12-2.12a1.5 1.5 0 00-1.061-.44H4.5A2.25 2.25 0 002.25 6v8.25" />
                    </svg>
                  ),
                  onClick: () => setShowExplorer((v) => !v),
                },
                {
                  key: "search",
                  label: t("agent.menuSearch"),
                  hint: W ? "Ctrl+Shift+F" : "⇧⌘F",
                  icon: (
                    <svg className="h-2.5 w-2.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                      <circle cx="11" cy="11" r="7" />
                      <path strokeLinecap="round" d="M20 20l-3.5-3.5" />
                    </svg>
                  ),
                  onClick: () => {
                    setViewMenuOpen(false);
                    setGlobalSearchOpen(true);
                    setShowExplorer(true);
                  },
                },
                {
                  key: "git",
                  label: t("agent.menuGit"),
                  dividerBefore: true,
                  hint: "⌥G",
                  icon: (
                    <svg className="h-2.5 w-2.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                      <circle cx="6" cy="5" r="2" />
                      <circle cx="18" cy="5" r="2" />
                      <circle cx="6" cy="19" r="2" />
                      <path strokeLinecap="round" strokeLinejoin="round" d="M6 7v10M6 7c0 4 12 5 12-2" />
                    </svg>
                  ),
                  disabled: !workspaceRoot,
                  onClick: () => {
                    setShowGitPanel((v) => {
                      const next = !v;
                      if (next) { setShowExplorer(true); openDrawer("code"); }
                      return next;
                    });
                  },
                },
                {
                  key: "workflow",
                  label: t("agent.menuWorkflow"),
                  icon: (
                    <svg className="h-2.5 w-2.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M4 7h5l2 3h9M4 17h5l2-3h9" />
                    </svg>
                  ),
                  disabled: !workspaceRoot,
                  onClick: () => {
                    setShowWorkflowPanel((v) => {
                      const next = !v;
                      if (next) { setShowExplorer(true); openDrawer("code"); }
                      return next;
                    });
                  },
                },
                {
                  key: "tasks",
                  label: t("agent.menuTasks"),
                  dividerBefore: true,
                  badge: isRunning,
                  icon: (
                    <svg className="h-2.5 w-2.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                      <rect x="3" y="3" width="7" height="7" rx="1" />
                      <rect x="14" y="3" width="7" height="7" rx="1" />
                      <rect x="3" y="14" width="7" height="7" rx="1" />
                      <rect x="14" y="14" width="7" height="7" rx="1" />
                    </svg>
                  ),
                  onClick: () => {
                    setViewMenuOpen(false);
                    setTasksOpen(true);
                  },
                },
                {
                  key: "rest",
                  label: t("agent.menuRest"),
                  hint: "",
                  icon: (
                    <svg className="h-2.5 w-2.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M13 10V3L4 14h7v7l9-11h-7z" />
                    </svg>
                  ),
                  onClick: () => {
                    setViewMenuOpen(false);
                    onOpenRestTab?.();
                  },
                },
                ...(workspaceRoot
                  ? [{
                      key: "trust",
                      label: workspaceTrusted ? t("agent.menuReadOnly") : t("agent.menuTrust"),
                      dividerBefore: true,
                      icon: (
                        <svg fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                          <path d="M12 3 5 6v5c0 4.5 3 8 7 10 4-2 7-5.5 7-10V6Z" />
                          {!workspaceTrusted && <path d="m9 12 2 2 4-4" />}
                        </svg>
                      ),
                      onClick: () => onWorkspaceTrustChange?.(!workspaceTrusted),
                    }]
                  : []),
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

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {codeMode ? (
          <>
            {/* Editor — takes the main space in both layouts */}
            <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">{codeView}</div>
            {editorLayout === "hybrid" && (
              <>
                <div
                  onMouseDown={startChatDrag}
                  className="group relative z-10 -ms-px w-1 cursor-col-resize after:absolute after:inset-y-0 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:bg-transparent after:transition-colors hover:after:bg-[var(--m-accent)]/70 active:after:bg-[var(--m-accent)]"
                  title={t("agent.resizePanel")}
                />
                {/* Agent chat — docked beside the editor */}
                <aside
                  className="flex min-h-0 flex-col border-s border-[var(--m-border)]"
                  style={{ width: chatWidth, minWidth: chatWidth, flexShrink: 0 }}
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
          onOpen={(path) => { onSelectFile(path); }}
          onClose={() => setQuickOpen(false)}
        />
      )}
    </div>
  );
}
