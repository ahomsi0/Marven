"use client";

import type { Change } from "@/app/page/useLibrarySettings";
import { useRef, useEffect, useCallback, useState, useMemo, type MutableRefObject, type ReactNode } from "react";
import { Trans } from "react-i18next";
import type { EditorTab, CustomShortcut, MCPServer, PromptTemplate, AIProvider, EditorProblem } from "@/types";
import { SettingsModal } from "./SettingsModal";
import { InlineEditPrompt } from "./InlineEditPrompt";
import { CodeEditor, type CodeEditorActions } from "./CodeEditor";
import { TerminalView } from "./TerminalView";
import { ImagePreview } from "./ImagePreview";
import { PdfPreview } from "./PdfPreview";
import { MarkdownView } from "./MarkdownView";
import { useTheme } from "@/lib/theme";
import { useT } from "@/lib/i18n";
import { useBindingLabels } from "@/hooks/useBindingLabels";
import { decodePreviewRoot, workspacePreviewUrl } from "@/lib/previewUrl";
import { RestClientPanel } from "./RestClientPanel";
import { ProblemsPanel } from "./ProblemsPanel";
import { FileTypeIcon } from "./FileExplorer";
import { Icon } from "./Icons";
import { IconButton } from "./IconButton";
import { mainButton, smallButton } from "./settings/styles";
import type { VoiceState } from "@/hooks/useVoice";

interface EditorPanelProps {
  workspaceRoot: string | null;
  selectedFilePath: string | null;
  fileContent: string;
  fileError?: string | null;
  isFileLoading: boolean;
  isFileDirty: boolean;
  terminalOutput: string;
  showTerminal: boolean;
  onToggleTerminal: () => void;
  /** Which sub-view is active when the bottom panel is expanded. */
  bottomTab?: "terminal" | "problems";
  onBottomTabChange?: (tab: "terminal" | "problems") => void;
  onFileContentChange: (value: string) => void;
  onSaveFile: () => void;
  onCloseFile?: () => void;
  // Multi-tab props
  openTabs: EditorTab[];
  activeTabIndex: number;
  fileBuffers: Map<string, { content: string; dirty: boolean; loading: boolean }>;
  /** Cross-file LSP edit handler (F2 rename, etc.). When omitted, multi-file edits are dropped. */
  onApplyWorkspaceEdit?: (edit: import("@/types").LspWorkspaceEdit) => Promise<void>;
  /** Inline-completion settings (enabled/provider/model/debounce). When null/undefined or disabled, no ghost text. */
  inlineCompletions?: import("@/lib/completion/settingsClient").InlineCompletionSettings | null;
  onSelectTab: (index: number) => void;
  onCloseTab: (index: number) => void;
  onReorderTabs: (from: number, to: number) => void;
  // Settings tab props
  shortcuts?: CustomShortcut[];
  promptTemplates?: PromptTemplate[];
  mcpServers?: MCPServer[];
  onSaveShortcuts?: (change: Change<CustomShortcut>) => void;
  onSaveTemplates?: (change: Change<PromptTemplate>) => void;
  onSaveMCPServers?: (change: Change<MCPServer>) => void;
  voiceDiagnostics?: {
    isVoiceSupported: boolean;
    voiceState: VoiceState;
    wakeEnabled: boolean;
    speechEnabled: boolean;
    sttProvider: "local" | "groq";
    ttsProvider: "system" | "elevenlabs";
    isSpeakingNow: boolean;
    voiceError: string | null;
    lastHeard: string;
  };
  // Empty state action props
  onToggleChat?: () => void;
  /** Replaces the tabs + editor area (e.g. the Changes diff) while keeping the
   *  bottom terminal panel and status bar in place. */
  mainContent?: ReactNode;
  onCommandPalette?: () => void;
  // Find / Replace bar — state lifted to AgentWorkspace so ⌘F shortcuts can
  // drive it. The ref lets the parent invoke navigation/focus.
  findOpen?: boolean;
  replaceVisible?: boolean;
  onCloseFind?: () => void;
  onToggleReplace?: () => void;
  // editorActionsRef — same ref as the old findActionsRef but with inline-edit
  // trigger added. Renamed via interface but kept name on the prop for
  // backward compat with callers.
  findActionsRef?: MutableRefObject<{
    next: () => void;
    prev: () => void;
    focus: () => void;
    triggerInlineEdit: () => void;
  } | null>;
  // Direct handle on the underlying CodeEditor actions. Used by parents that
  // need to drive the editor (e.g. global-search jumping to a specific line).
  editorActionsRef?: MutableRefObject<CodeEditorActions | null>;
  // ⌘K inline edit — provider/model are needed to drive the API call.
  provider?: AIProvider;
  model?: string;
  // Preview tab
  onOpenPreview?: (url: string) => void;
  /** Root-relative path of the workspace's top-level index.html, when it has one. */
  siteEntry?: string | null;
  /** Opens that page in an editor tab and its preview tab. */
  onPreviewSite?: () => void;
  /** When true, shows a scroll progress indicator on the right edge of the code editor. */
  showMinimap?: boolean;
  /** LSP diagnostics aggregated for the Problems tab. */
  problems?: EditorProblem[];
  onProblemSelect?: (path: string, line: number, column: number) => void;
  /** Persist editor scroll position per file tab (code files only). */
  onEditorScroll?: (scrollTop: number) => void;
}

// ── Preview pane ───────────────────────────────────────────────────────────────

function PreviewPane({ url, workspaceRoot, onClose: _onClose }: { url: string; workspaceRoot?: string; onClose?: () => void }) {
  const { t } = useT();
  const [currentUrl, setCurrentUrl] = useState(url);
  const [inputUrl, setInputUrl] = useState(url);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  function navigate(target: string) {
    let resolved = target.trim();
    if (resolved.startsWith("file://")) {
      // Convert file:// → HTTP serve endpoint so the iframe can load it
      const filePath = decodeURIComponent(resolved.replace(/^file:\/\//, ""));
      // Inside the workspace: the path-shaped preview route, so the page's
      // relative links (CSS, JS, images) resolve too.
      resolved = workspaceRoot && filePath.startsWith(`${workspaceRoot}/`)
        ? workspacePreviewUrl(workspaceRoot, filePath.slice(workspaceRoot.length + 1))
        : `/api/workspace/serve?path=${encodeURIComponent(filePath)}${
            workspaceRoot ? `&root=${encodeURIComponent(workspaceRoot)}` : ""
          }`;
    } else if (!resolved.startsWith("http://") && !resolved.startsWith("https://") && !resolved.startsWith("/")) {
      resolved = `https://${resolved}`;
    }
    setCurrentUrl(resolved);
    setInputUrl(resolved);
  }

  function refresh() {
    if (iframeRef.current) {
      const src = iframeRef.current.src;
      iframeRef.current.src = "about:blank";
      setTimeout(() => { if (iframeRef.current) iframeRef.current.src = src; }, 50);
    }
  }

  async function openInBrowser() {
    const raw = currentUrl?.trim() ?? "";
    if (!raw) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const electron = (window as any).marvenElectron;
    // A page in a workspace folder: its in-app address is under /api/, which
    // needs Marven's API token, so serve the folder on 127.0.0.1 instead.
    const local = /^\/api\/workspace\/preview\/@([^/?#]+)\/([^?#]*)/.exec(raw);
    const root = local ? decodePreviewRoot(local[1]) : null;
    if (local && root && electron?.openFolderInBrowser) {
      try {
        const res = await electron.openFolderInBrowser(root, local[2]);
        if (res?.ok) return;
      } catch {
        /* fall through to the plain address */
      }
    }
    let absolute: string;
    try {
      absolute = new URL(raw, window.location.origin).href;
    } catch {
      return;
    }
    if (electron?.openExternal) void electron.openExternal(absolute, "default").catch(() => {});
    else window.open(absolute, "_blank", "noopener,noreferrer");
  }

  return (
    <div className="flex h-full flex-col bg-[var(--m-bg)]">
      {/* URL bar */}
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-[var(--m-border-subtle)] px-1.5">
        <IconButton icon="arrow-clockwise" turns label={t("panels.shared.refresh")} onClick={refresh} />
        <input
          type="text"
          value={inputUrl}
          onChange={(e) => setInputUrl(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") navigate(inputUrl); }}
          onFocus={(e) => e.target.select()}
          className="h-7 min-w-0 flex-1 rounded-md border border-transparent bg-[var(--m-surface-2)] px-2.5 text-ui text-[var(--m-text)] outline-none transition-colors focus:border-[var(--m-accent)]"
        />
        <IconButton icon="arrow-square-out" label={t("companion.preview.openInBrowser")} onClick={() => void openInBrowser()} />
      </div>
      {/* iframe */}
      <iframe
        ref={iframeRef}
        src={currentUrl}
        className="min-h-0 flex-1 border-0 bg-white"
        // Keep preview scripts functional, but give the document an opaque
        // origin so workspace HTML cannot read or mutate Marven's local APIs.
        sandbox="allow-scripts"
        title={t("agent.previewTab")}
      />
    </div>
  );
}

const FIELD = "h-7 w-48 min-w-0 rounded-md border border-[var(--m-border)] bg-[var(--m-bg)] px-2 font-mono text-caption text-[var(--m-text)] outline-none transition-colors hover:border-[var(--m-text-faint)] placeholder:text-[var(--m-text-faint)] focus:border-[var(--m-accent)]";

// ─────────────────────────────────────────────────────────────────────────────

export function EditorPanel({
  workspaceRoot,
  selectedFilePath,
  fileContent,
  fileError,
  isFileLoading,
  isFileDirty,
  terminalOutput,
  showTerminal,
  onToggleTerminal,
  onFileContentChange,
  onSaveFile,
  openTabs,
  activeTabIndex,
  fileBuffers,
  onApplyWorkspaceEdit,
  inlineCompletions,
  onSelectTab,
  onCloseTab,
  onReorderTabs,
  shortcuts = [],
  promptTemplates = [],
  mcpServers = [],
  onSaveShortcuts,
  onSaveTemplates,
  onSaveMCPServers,
  voiceDiagnostics,
  onToggleChat,
  mainContent,
  onCommandPalette,
  findOpen = false,
  replaceVisible = false,
  onCloseFind,
  onToggleReplace,
  findActionsRef,
  editorActionsRef: externalEditorActionsRef,
  provider = "groq",
  model = "",
  onOpenPreview,
  siteEntry = null,
  onPreviewSite,
  showMinimap = false,
  problems = [],
  onProblemSelect,
  onEditorScroll,
  bottomTab = "terminal",
  onBottomTabChange,
}: EditorPanelProps) {
  const { theme } = useTheme();
  const { t } = useT();
  const keys = useBindingLabels();
  const editorActionsRef = useRef<CodeEditorActions | null>(null);
  const findInputRef = useRef<HTMLInputElement>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [isWindows, setIsWindows] = useState(false);
  useEffect(() => {
    const el = (window as unknown as { marvenElectron?: { platform?: string } }).marvenElectron;
    setIsWindows(el?.platform === "win32");
  }, []);

  // Find / Replace state — query strings and current active match index.
  const [findQuery, setFindQuery] = useState("");
  const [replaceQuery, setReplaceQuery] = useState("");
  const [activeMatch, setActiveMatch] = useState(0);

  // ⌘K Inline AI edit state. We capture the selection's character offsets at
  // trigger time so that even if the editor loses focus to the prompt input,
  // we still know what range to splice.
  const [inlineEdit, setInlineEdit] = useState<{
    selection: string;
    start: number;
    end: number;
  } | null>(null);
  // Brief floating tooltip when the user presses ⌘K without a selection.
  const [noSelectionHint, setNoSelectionHint] = useState(false);
  useEffect(() => {
    if (!noSelectionHint) return;
    const t = setTimeout(() => setNoSelectionHint(false), 3000);
    return () => clearTimeout(t);
  }, [noSelectionHint]);

  const activeFileName = selectedFilePath?.split("/").pop() ?? null;
  const fileExt = activeFileName?.split(".").pop()?.toLowerCase() ?? "";
  // Tab content type — drives whether we render the code editor, a markdown
  // preview, an image, or a PDF. All four use the same EditorTab "file" kind
  // (the underlying buffer is still fetched the same way); only the renderer
  // differs.
  const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "svg"]);
  const PDF_EXTS = new Set(["pdf"]);
  const MARKDOWN_EXTS = new Set(["md", "mdx", "markdown"]);
  const isImage = IMAGE_EXTS.has(fileExt);
  const isPdf = PDF_EXTS.has(fileExt);
  const isMarkdown = MARKDOWN_EXTS.has(fileExt);
  // Side-by-side markdown preview is opt-in via a per-tab toggle so users
  // who want to edit the raw markdown can disable it.
  const [markdownPreview, setMarkdownPreview] = useState(true);
  const projectName = workspaceRoot?.split("/").filter(Boolean).pop() ?? t("panels.shared.workspace");
  const activeTabForScroll =
    activeTabIndex >= 0 && activeTabIndex < openTabs.length ? openTabs[activeTabIndex] : null;
  const tabScrollRestore =
    activeTabForScroll?.kind === "file" && typeof activeTabForScroll.scrollTop === "number"
      ? activeTabForScroll.scrollTop
      : undefined;
  const relativeFilePath = workspaceRoot && selectedFilePath
    ? selectedFilePath.startsWith(workspaceRoot)
      ? selectedFilePath.slice(workspaceRoot.length).replace(/^\//, "")
      : activeFileName ?? ""
    : activeFileName ?? "";

  // Breadcrumb path segments — project name + relative file path slices.
  const breadcrumbSegments = useMemo(() => {
    if (!selectedFilePath) return [] as string[];
    const parts = relativeFilePath ? relativeFilePath.split("/").filter(Boolean) : [];
    return [projectName, ...parts];
  }, [selectedFilePath, relativeFilePath, projectName]);

  // ── Find / Replace ───────────────────────────────────────────────────────
  // Compute substring matches case-insensitively. Empty query → no matches.
  // We do NOT use regex on the user input — treat the query as literal text.
  const matches = useMemo<Array<{ start: number; end: number }>>(() => {
    if (!findQuery || isFileLoading) return [];
    const hay = fileContent.toLowerCase();
    const needle = findQuery.toLowerCase();
    if (!needle) return [];
    const out: Array<{ start: number; end: number }> = [];
    let i = 0;
    while (i <= hay.length - needle.length) {
      const idx = hay.indexOf(needle, i);
      if (idx === -1) break;
      out.push({ start: idx, end: idx + needle.length });
      i = idx + needle.length;
      // Cap to avoid pathological cases (e.g. searching "a" in a huge buffer).
      if (out.length >= 5000) break;
    }
    return out;
  }, [findQuery, fileContent, isFileLoading]);
  const totalMatches = matches.length;

  // Clamp activeMatch when the matches array shrinks.
  useEffect(() => {
    if (totalMatches === 0) {
      if (activeMatch !== 0) setActiveMatch(0);
    } else if (activeMatch >= totalMatches) {
      setActiveMatch(totalMatches - 1);
    }
  }, [totalMatches, activeMatch]);

  // Scroll the active match into view via the CodeMirror actions API.
  const scrollMatchIntoView = useCallback((index: number) => {
    if (index < 0 || index >= matches.length) return;
    const offset = matches[index].start;
    editorActionsRef.current?.scrollToPos(offset);
  }, [matches]);

  const goToNext = useCallback(() => {
    if (totalMatches === 0) return;
    const next = (activeMatch + 1) % totalMatches;
    setActiveMatch(next);
    scrollMatchIntoView(next);
  }, [totalMatches, activeMatch, scrollMatchIntoView]);

  const goToPrev = useCallback(() => {
    if (totalMatches === 0) return;
    const prev = (activeMatch - 1 + totalMatches) % totalMatches;
    setActiveMatch(prev);
    scrollMatchIntoView(prev);
  }, [totalMatches, activeMatch, scrollMatchIntoView]);

  const replaceOne = useCallback(() => {
    if (totalMatches === 0) return;
    const m = matches[activeMatch];
    const newContent = fileContent.slice(0, m.start) + replaceQuery + fileContent.slice(m.end);
    onFileContentChange(newContent);
    // Stay on the same index — what was at N+1 slots into N after splice. The
    // clamp effect handles the case where we replaced the last match. The
    // recomputed `matches` array (via the fileContent change) will refresh
    // the overlay highlight to the new active position.
  }, [totalMatches, matches, activeMatch, replaceQuery, fileContent, onFileContentChange]);

  const replaceAll = useCallback(() => {
    if (totalMatches === 0) return;
    // Walk backwards so earlier indices stay valid as we splice.
    let next = fileContent;
    for (let i = matches.length - 1; i >= 0; i--) {
      const m = matches[i];
      next = next.slice(0, m.start) + replaceQuery + next.slice(m.end);
    }
    onFileContentChange(next);
    setActiveMatch(0);
  }, [totalMatches, matches, replaceQuery, fileContent, onFileContentChange]);

  // Accept the AI rewrite — splice `replacement` into `fileContent` at the
  // captured offsets. We deliberately do NOT manipulate trailing newlines:
  // the spec calls for preserving the file's existing trailing-newline
  // behavior, which means treating the replacement as a verbatim substitution
  // for the selected range.
  const acceptInlineEdit = useCallback((replacement: string) => {
    if (!inlineEdit) return;
    const next =
      fileContent.slice(0, inlineEdit.start) +
      replacement +
      fileContent.slice(inlineEdit.end);
    onFileContentChange(next);
    setInlineEdit(null);
    requestAnimationFrame(() => editorActionsRef.current?.focus());
  }, [inlineEdit, fileContent, onFileContentChange]);

  const rejectInlineEdit = useCallback(() => {
    setInlineEdit(null);
    requestAnimationFrame(() => editorActionsRef.current?.focus());
  }, []);

  // ⌘K Inline edit trigger — reads the CodeMirror selection. If empty (no
  // actual range highlighted), surface the "Select code first" hint and bail.
  // Otherwise capture the [start, end) range + text and open the bar.
  const triggerInlineEdit = useCallback(() => {
    if (!selectedFilePath || isFileLoading) return;
    const sel = editorActionsRef.current?.getSelection();
    if (!sel || sel.text.length === 0) {
      setNoSelectionHint(true);
      return;
    }
    setNoSelectionHint(false);
    setInlineEdit({ selection: sel.text, start: sel.from, end: sel.to });
  }, [selectedFilePath, isFileLoading]);

  // Publish actions for the parent (AgentWorkspace) to drive via shortcuts.
  useEffect(() => {
    if (!findActionsRef) return;
    findActionsRef.current = {
      next: goToNext,
      prev: goToPrev,
      focus: () => {
        const el = findInputRef.current;
        if (!el) return;
        el.focus();
        el.select();
      },
      triggerInlineEdit,
    };
    return () => {
      if (findActionsRef) findActionsRef.current = null;
    };
  }, [findActionsRef, goToNext, goToPrev, triggerInlineEdit]);

  // When the find bar opens, focus its input. When it closes, clear the
  // active match index so subsequent re-opens start from the top.
  useEffect(() => {
    if (findOpen) {
      requestAnimationFrame(() => {
        const el = findInputRef.current;
        if (el) {
          el.focus();
          el.select();
        }
      });
    } else {
      setActiveMatch(0);
    }
  }, [findOpen]);

  // When activeMatch changes (e.g. via ⌘G outside the bar), scroll it in view.
  useEffect(() => {
    if (findOpen && totalMatches > 0) {
      scrollMatchIntoView(activeMatch);
    }
    // We only want this to fire on activeMatch changes, not on every match
    // recomputation — otherwise typing in the find input would force-scroll.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeMatch]);

  function closeFindAndReturnFocus() {
    onCloseFind?.();
    requestAnimationFrame(() => editorActionsRef.current?.focus());
  }

  // Detect language label for status bar
  const langLabel = ["ts", "tsx"].includes(fileExt)
    ? "TypeScript"
    : ["js", "jsx"].includes(fileExt)
    ? "JavaScript"
    : fileExt.toUpperCase() || t("panels.editor.plainText");

  const activeTab = activeTabIndex >= 0 && activeTabIndex < openTabs.length ? openTabs[activeTabIndex] : null;
  const isSettingsTabActive = activeTab?.kind === "settings";
  const isPreviewTabActive = activeTab?.kind === "preview";
  const isRestTabActive = activeTab?.kind === "rest";

  return (
    <div className="flex h-full min-w-0 flex-col bg-[var(--m-bg)]">
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {mainContent ? (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">{mainContent}</div>
        ) : (
        /* Editor */
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {/* Multi-tab strip */}
          {openTabs.length > 0 && (
            <div
              role="tablist"
              aria-label={t("access.openFiles")}
              className="flex shrink-0 items-stretch overflow-x-auto overflow-y-hidden bg-[var(--m-sidebar)] shadow-[inset_0_-1px_0_var(--m-border-subtle)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              onDragLeave={(e) => {
                // Only clear if leaving the tab strip entirely (not entering a child)
                if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                  setDragOverIndex(null);
                }
              }}
            >
              {openTabs.map((tab, i) => {
                const isActive = i === activeTabIndex;
                const label = tab.kind === "settings"
                  ? t("common.settings")
                  : tab.kind === "preview"
                  ? (() => { try { return new URL(tab.url).hostname || t("agent.previewTab"); } catch { return t("agent.previewTab"); } })()
                  : tab.kind === "rest"
                  ? "REST"
                  : tab.path.split("/").pop() ?? tab.path;
                const buffer = tab.kind === "file" ? fileBuffers.get(tab.path) : null;
                const isDirty = buffer?.dirty ?? false;
                return (
                  <div
                    key={tab.kind === "file" ? `file:${tab.path}` : tab.kind === "preview" ? `preview:${tab.url}` : tab.kind === "rest" ? `rest:${tab.requestId}` : "settings"}
                    role="tab"
                    aria-selected={isActive}
                    aria-label={isDirty ? t("access.unsavedTab", { name: label }) : label}
                    tabIndex={isActive ? 0 : -1}
                    onKeyDown={(e) => {
                      if (e.target !== e.currentTarget) return;
                      const last = openTabs.length - 1;
                      const step = document.documentElement.dir === "rtl" ? -1 : 1;
                      const to = e.key === "ArrowLeft" ? i - step : e.key === "ArrowRight" ? i + step : e.key === "Home" ? 0 : e.key === "End" ? last : null;
                      if (to !== null) {
                        e.preventDefault();
                        const next = Math.min(last, Math.max(0, to));
                        if (e.shiftKey && (e.metaKey || e.ctrlKey)) onReorderTabs(i, next);
                        else onSelectTab(next);
                        (e.currentTarget.parentElement?.querySelectorAll<HTMLElement>('[role="tab"]')[next])?.focus();
                      } else if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onSelectTab(i);
                      } else if (e.key === "Delete" || e.key === "Backspace") {
                        e.preventDefault();
                        onCloseTab(i);
                      }
                    }}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData("text/plain", String(i));
                      e.dataTransfer.effectAllowed = "move";
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.dataTransfer.dropEffect = "move";
                      setDragOverIndex(i);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragOverIndex(null);
                      const from = Number(e.dataTransfer.getData("text/plain"));
                      if (!isNaN(from)) onReorderTabs(from, i);
                    }}
                    onDragEnd={() => setDragOverIndex(null)}
                    onClick={() => onSelectTab(i)}
                    className={`group relative flex h-9 shrink-0 cursor-pointer items-center gap-2 border-b border-e border-e-[var(--m-border-subtle)] ps-3 pe-1.5 text-ui transition-colors ${
                      isActive
                        ? "border-b-transparent bg-[var(--m-bg)] text-[var(--m-text)]"
                        : "border-b-[var(--m-border-subtle)] text-[var(--m-text-muted)] hover:bg-[var(--m-surface)] hover:text-[var(--m-text)]"
                    }`}
                    title={tab.kind === "file" ? tab.path : tab.kind === "preview" ? tab.url : tab.kind === "rest" ? t("panels.editor.restClient") : t("common.settings")}
                  >
                    {/* Drop indicator: a line on the edge the tab will land at */}
                    {dragOverIndex === i && (
                      <span className="pointer-events-none absolute inset-y-0 start-0 w-0.5 bg-[var(--m-accent)]" />
                    )}
                    {tab.kind === "file" ? (
                      <FileTypeIcon name={label} />
                    ) : (
                      <Icon name={tab.kind === "preview" ? "app-window" : tab.kind === "rest" ? "lightning" : "gear-six"} className="h-3.5 w-3.5" />
                    )}
                    <span>{label}</span>
                    {/* The unsaved dot sits where Close appears. */}
                    <span className="relative flex">
                      <IconButton
                        icon="x"
                        label={t("panels.editor.closeTab", { name: label })}
                        onClick={(e) => { e.stopPropagation(); onCloseTab(i); }}
                        iconClassName="h-3 w-3"
                        className={`peer !h-6 !w-6 focus-visible:opacity-100 group-hover:opacity-100 ${isActive && !isDirty ? "" : "opacity-0"}`}
                      />
                      {isDirty && (
                        <span className="pointer-events-none absolute inset-0 m-auto h-2 w-2 rounded-full bg-[var(--m-accent)] group-hover:opacity-0 peer-focus-visible:opacity-0" />
                      )}
                    </span>
                  </div>
                );
              })}
              {/* Save button lives in tab bar header area — shown when active file is dirty */}
              {isFileDirty && !isSettingsTabActive && !isPreviewTabActive && !isRestTabActive && (
                <div className="ms-auto flex items-center px-1">
                  <button
                    type="button"
                    onClick={onSaveFile}
                    className={smallButton}
                  >
                    {t("common.save")}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Breadcrumbs — between tab strip and find bar, when a file is open. */}
          {selectedFilePath && !isSettingsTabActive && !isPreviewTabActive && !isRestTabActive && breadcrumbSegments.length > 0 && (
            <div className="flex h-7 shrink-0 items-center gap-1 overflow-x-auto ps-3 pe-1 text-caption text-[var(--m-text-faint)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {breadcrumbSegments.map((seg, i) => {
                const isLast = i === breadcrumbSegments.length - 1;
                return (
                  <span key={`${i}-${seg}`} className="flex items-center gap-1 whitespace-nowrap">
                    <span className={isLast ? "text-[var(--m-text-muted)]" : ""}>
                      {seg}
                    </span>
                    {!isLast && (
                      <Icon name="caret-right" className="h-3 w-3 rtl:-scale-x-100" />
                    )}
                  </span>
                );
              })}
              {/* Preview button — shown only for HTML/HTM files */}
              {activeTab?.kind === "file" && /\.(html?|htm)$/i.test(activeTab.path) && (
                <button
                  type="button"
                  onClick={() => {
                    if (activeTab.kind === "file") {
                      // Path-shaped preview URL with the workspace root in the
                      // path, so relative links inside the HTML (style.css,
                      // app.js, img/foo.png) resolve to the same folder.
                      const rel =
                        workspaceRoot && activeTab.path.startsWith(`${workspaceRoot}/`)
                          ? activeTab.path.slice(workspaceRoot.length + 1)
                          : activeTab.path;
                      onOpenPreview?.(
                        workspaceRoot
                          ? workspacePreviewUrl(workspaceRoot, rel)
                          : `/api/workspace/preview/${rel.split("/").map(encodeURIComponent).join("/")}`,
                      );
                    }
                  }}
                  title={t("agent.previewTabTitle")}
                  aria-label={t("agent.previewTabTitle")}
                  className="ms-auto flex h-full shrink-0 items-center gap-1.5 rounded-md px-2 text-ui text-[var(--m-text-muted)] transition-colors hover:bg-[var(--m-surface-2)] hover:text-[var(--m-text)]"
                >
                  <Icon name="app-window" className="h-3.5 w-3.5" />
                  {t("agent.previewTab")}
                </button>
              )}
            </div>
          )}

          {/* Find / Replace bar — slides in above the editor when active */}
          {findOpen && selectedFilePath && !isSettingsTabActive && !isRestTabActive && (
            <div className="flex flex-col gap-1.5 border-b border-[var(--m-border-subtle)] px-2 py-1.5">
              {/* Find row */}
              <div className="flex items-center gap-1">
                {/* Toggle for replace row — chevron */}
                <IconButton
                  icon={replaceVisible ? "caret-down" : "caret-right"}
                  iconClassName={`h-3 w-3 ${replaceVisible ? "" : "rtl:-scale-x-100"}`}
                  label={replaceVisible ? t("panels.shared.hideReplace") : t("panels.shared.showReplace")}
                  aria-expanded={replaceVisible}
                  onClick={onToggleReplace}
                />

                <input
                  ref={findInputRef}
                  value={findQuery}
                  onChange={(e) => setFindQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      if (e.shiftKey) goToPrev();
                      else goToNext();
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      closeFindAndReturnFocus();
                    }
                  }}
                  placeholder={t("palette.agent.find")}
                  spellCheck={false}
                  className={FIELD}
                />
                <IconButton icon="caret-up" label={t("panels.editor.previousMatch", { keys: keys("prev-match") })} onClick={goToPrev} disabled={totalMatches === 0} />
                <IconButton icon="caret-down" label={t("panels.editor.nextMatch", { keys: keys("next-match") })} onClick={goToNext} disabled={totalMatches === 0} />
                <span className="min-w-16 truncate text-caption text-[var(--m-text-muted)] tabular-nums">
                  {totalMatches > 0
                    ? t("browser.findCount", { active: activeMatch + 1, total: totalMatches })
                    : findQuery
                    ? t("browser.findNone")
                    : ""}
                </span>

                <IconButton icon="x" label={t("panels.shared.closeEsc")} onClick={closeFindAndReturnFocus} className="ms-auto" />
              </div>

              {/* Replace row */}
              {replaceVisible && (
                <div className="flex items-center gap-1">
                  <div className="w-7 shrink-0" />{/* spacer to align with chevron above */}
                  <input
                    value={replaceQuery}
                    onChange={(e) => setReplaceQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        replaceOne();
                      } else if (e.key === "Escape") {
                        e.preventDefault();
                        closeFindAndReturnFocus();
                      }
                    }}
                    placeholder={t("replace.confirm")}
                    spellCheck={false}
                    className={FIELD}
                  />
                  <button
                    type="button"
                    onClick={replaceOne}
                    disabled={totalMatches === 0}
                    title={t("panels.editor.replaceCurrent")}
                    className={smallButton}
                  >
                    {t("replace.confirm")}
                  </button>
                  <button
                    type="button"
                    onClick={replaceAll}
                    disabled={totalMatches === 0}
                    title={t("panels.editor.replaceAll")}
                    className={smallButton}
                  >
                    {t("panels.editor.all")}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Content area — depends on active tab */}
          {isRestTabActive && activeTab?.kind === "rest" ? (
            /* REST client tab content */
            <div className="min-h-0 flex-1 overflow-hidden">
              <RestClientPanel requestId={activeTab.requestId} workspaceRoot={workspaceRoot} />
            </div>
          ) : isPreviewTabActive && activeTab?.kind === "preview" ? (
            /* Preview tab content */
            <div className="min-h-0 flex-1 overflow-hidden">
              <PreviewPane
                key={activeTab.url}
                url={activeTab.url}
                workspaceRoot={workspaceRoot ?? undefined}
                onClose={() => {
                  const previewIdx = openTabs.findIndex((t) => t.kind === "preview");
                  if (previewIdx >= 0) onCloseTab(previewIdx);
                }}
              />
            </div>
          ) : isSettingsTabActive ? (
            /* Settings tab content */
            <div className="min-h-0 flex-1 overflow-hidden bg-[var(--m-bg)]">
              <SettingsModal
                inline
                workspaceRoot={workspaceRoot}
                shortcuts={shortcuts}
                promptTemplates={promptTemplates}
                mcpServers={mcpServers}
                onSave={onSaveShortcuts ?? (() => {})}
                onSaveTemplates={onSaveTemplates ?? (() => {})}
                onSaveMCPServers={onSaveMCPServers ?? (() => {})}
                voiceDiagnostics={voiceDiagnostics}
                onClose={() => {
                  const settingsIdx = openTabs.findIndex((t) => t.kind === "settings");
                  if (settingsIdx >= 0) onCloseTab(settingsIdx);
                }}
              />
            </div>
          ) : selectedFilePath ? (
            /* File editor */
            <>
              {fileError && (
                <div className="bg-[var(--m-danger)]/10 px-3 py-2 text-ui text-[var(--m-danger)]">
                  {t("panels.editor.fileError", { error: fileError })}
                </div>
              )}
              <div className="relative flex min-h-0 flex-1 overflow-hidden">
                {isFileLoading ? (
                  <div className="flex h-full w-full items-center justify-center text-ui text-[var(--m-text-muted)]">
                    {t("palette.loading")}
                  </div>
                ) : isImage ? (
                  <ImagePreview
                    path={relativeFilePath ?? selectedFilePath ?? ""}
                    name={activeFileName ?? ""}
                    workspaceRoot={workspaceRoot}
                  />
                ) : isPdf ? (
                  <PdfPreview path={relativeFilePath ?? selectedFilePath ?? ""} workspaceRoot={workspaceRoot} />
                ) : isMarkdown ? (
                  // One editor per file: a shared one would let undo reach into the previous file's text.
                  <MarkdownView
                    key={`${workspaceRoot ?? ""}:${selectedFilePath}`}
                    value={fileContent}
                    onChange={onFileContentChange}
                    onSave={onSaveFile}
                    theme={theme}
                    preview={markdownPreview}
                    onTogglePreview={() => setMarkdownPreview((v) => !v)}
                    onReady={(actions) => {
                      editorActionsRef.current = actions;
                      if (externalEditorActionsRef) externalEditorActionsRef.current = actions;
                    }}
                  />
                ) : (
                  <CodeEditor
                    key={`${workspaceRoot ?? ""}:${selectedFilePath}`}
                    value={fileContent}
                    onChange={onFileContentChange}
                    language={fileExt}
                    theme={theme}
                    onSave={onSaveFile}
                    showMinimap={showMinimap}
                    filePath={selectedFilePath ?? undefined}
                    workspaceRoot={workspaceRoot ?? undefined}
                    onApplyWorkspaceEdit={onApplyWorkspaceEdit}
                    inlineCompletions={inlineCompletions}
                    tabScrollRestore={tabScrollRestore}
                    onScrollPositionChange={onEditorScroll}
                    onReady={(actions) => {
                      editorActionsRef.current = actions;
                      // Mirror the handle outward so parents (AgentWorkspace)
                      // can drive scrollToLine after global-search clicks.
                      if (externalEditorActionsRef) {
                        externalEditorActionsRef.current = actions;
                      }
                    }}
                  />
                )}
                {/* "Select code first" hint — floating chip top-right of the
                    editor area, dismisses after 3s. */}
                {noSelectionHint && (
                  <div className="pop-in pointer-events-none absolute end-3 top-3 z-10 rounded-lg border border-[var(--m-border-subtle)] bg-[var(--m-surface-2)] px-2.5 py-1.5 text-ui text-[var(--m-text)] shadow-2xl">
                    <Trans
                      t={t}
                      i18nKey="panels.editor.selectFirst"
                      components={{ kbd: <kbd dir="ltr" className="font-sans">{keys("inline-ai-edit")}</kbd> }}
                    />
                  </div>
                )}
              </div>
              {/* Inline edit prompt bar — anchored at the bottom of the editor
                  area (above the terminal). Renders only when a selection has
                  been captured. */}
              {inlineEdit && (
                <InlineEditPrompt
                  selection={inlineEdit.selection}
                  language={fileExt}
                  provider={provider}
                  model={model}
                  onAccept={acceptInlineEdit}
                  onReject={rejectInlineEdit}
                />
              )}
            </>
          ) : (
            /* Empty editor state — what to do next, with real shortcuts */
            <div className="flex flex-1 flex-col items-center justify-center px-4">
              <div className="w-72 max-w-full">
                <p className="text-title font-semibold text-[var(--m-text)]">{t("agent.noFileOpen")}</p>
                <p className="mt-1 text-row text-[var(--m-text-muted)]">{t("agent.noFileHint")}</p>
                {siteEntry && onPreviewSite && (
                  <button
                    type="button"
                    onClick={onPreviewSite}
                    className={`mt-3 w-full ${mainButton}`}
                  >
                    <Icon name="app-window" />
                    {t("agent.previewSite")}
                  </button>
                )}
                <div className="-mx-2 mt-3 space-y-0.5 text-ui text-[var(--m-text)]">
                  {([
                    onToggleChat ? { label: t("panels.editor.showChat"), keys: keys("toggle-chat"), onClick: onToggleChat } : null,
                    { label: t("panels.editor.showCommands"), keys: keys("command-palette"), onClick: onCommandPalette },
                    { label: t("palette.agent.toggleTerminal"), keys: keys("toggle-terminal"), onClick: onToggleTerminal },
                  ].filter(Boolean) as { label: string; keys: string; onClick?: () => void }[]).map((row) => (
                    <button
                      key={row.label}
                      type="button"
                      onClick={row.onClick}
                      className="flex w-full items-center justify-between gap-3 rounded-md px-2 py-1.5 text-start transition-colors hover:bg-[var(--m-surface-2)] active:bg-[var(--m-surface-3)]"
                    >
                      <span>{row.label}</span>
                      <kbd dir="ltr" className="shrink-0 font-sans text-caption text-[var(--m-text-faint)]">{row.keys}</kbd>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
        )}
      </div>

      {/* Bottom panel — Terminal + Problems (LSP diagnostics). Closing it removes
          it entirely; ⌃` / "Toggle Terminal" / the Problems command bring it back. */}
      {showTerminal && (
        <div className="flex h-[260px] shrink-0 flex-col border-t border-[var(--m-border-subtle)]">
          <div className="flex h-9 shrink-0 cursor-default items-center gap-1 px-1.5">
            <button
              type="button"
              onClick={() => onBottomTabChange?.("terminal")}
              className={`flex h-7 items-center rounded-md px-2.5 text-ui transition-colors ${
                bottomTab === "terminal"
                  ? "bg-[var(--m-surface-2)] text-[var(--m-text)]"
                  : "text-[var(--m-text-muted)] hover:bg-[var(--m-surface-2)] hover:text-[var(--m-text)]"
              }`}
              title={t("agent.terminal")}
            >
              {t("agent.terminal")}
            </button>
            <button
              type="button"
              onClick={() => onBottomTabChange?.("problems")}
              className={`flex h-7 items-center rounded-md px-2.5 text-ui transition-colors ${
                bottomTab === "problems"
                  ? "bg-[var(--m-surface-2)] text-[var(--m-text)]"
                  : "text-[var(--m-text-muted)] hover:bg-[var(--m-surface-2)] hover:text-[var(--m-text)]"
              }`}
              title={t("panels.editor.problems")}
            >
              {t("panels.editor.problems")}{problems.length > 0 ? ` (${problems.length})` : ""}
            </button>
            <IconButton icon="x" label={t("agent.closePanel")} onClick={onToggleTerminal} className="ms-auto" />
          </div>
          <div className="min-h-0 flex-1 overflow-hidden">
            {bottomTab === "terminal" ? (
              workspaceRoot ? (
                <TerminalView
                  ptyId={`pty:${workspaceRoot}`}
                  cwd={workspaceRoot}
                  theme={theme}
                />
              ) : (
                <div className="flex h-full items-center justify-center px-3 py-2 text-ui text-[var(--m-text-muted)]">
                  {t("panels.editor.noTerminal")}
                </div>
              )
            ) : (
              <ProblemsPanel
                problems={problems}
                onSelect={(path, line, col) => onProblemSelect?.(path, line, col)}
              />
            )}
          </div>
        </div>
      )}

      {/* Status bar — the bottom panel's toggles live here so it can always be reopened */}
      <div className="flex h-7 shrink-0 items-center gap-0.5 border-t border-[var(--m-border-subtle)] px-1 text-caption text-[var(--m-text-muted)]">
        {([
          { id: "terminal", label: t("agent.terminal"), icon: "terminal-window" },
          { id: "problems", label: t("panels.editor.problems") + (problems.length > 0 ? ` ${problems.length}` : ""), icon: "warning" },
        ] as const).map(({ id, label, icon }) => {
          const active = showTerminal && bottomTab === id;
          return (
            <button
              key={id}
              type="button"
              aria-pressed={active}
              onClick={() => {
                if (active) onToggleTerminal();
                else {
                  onBottomTabChange?.(id);
                  if (!showTerminal) onToggleTerminal();
                }
              }}
              title={id === "terminal" ? t("panels.editor.toggleTerminal", { keys: keys("toggle-terminal") }) : t("panels.editor.toggleProblems")}
              className={`flex h-full shrink-0 items-center gap-1.5 rounded-md px-2 transition-colors hover:bg-[var(--m-surface-2)] hover:text-[var(--m-text)] ${
                active ? "bg-[var(--m-surface-2)] text-[var(--m-text)]" : ""
              } ${id === "problems" && problems.length > 0 && !active ? "text-[var(--m-warn)]" : ""}`}
            >
              <Icon name={icon} className="h-3.5 w-3.5" />
              {label}
            </button>
          );
        })}
        <div className="ms-auto flex min-w-0 items-center gap-3 px-2 text-[var(--m-text-faint)]">
          {activeFileName && <span className="truncate">{activeFileName}</span>}
          {selectedFilePath && <span className="shrink-0">{langLabel}</span>}
        </div>
      </div>
    </div>
  );
}
