import { useCallback, useEffect, useRef, useState } from "react";
import type { EditorTab, LspPosition, LspTextEdit, LspWorkspaceEdit, WorkspaceFile } from "@/types";
import { UNKNOWN_VERSION, sameRoot, toRelativePath, withLoadingBuffers, type FileBuffer } from "@/lib/editorBuffers";
import { formatBeforeSave, getFormatOnSave, isFormattable } from "@/lib/formatOnSave";
import i18n from "@/lib/i18n";
import { showNotice } from "@/lib/notices";
import { createRestRequest } from "@/lib/restStorage";
import type { Setter } from "./chatHelpers";

type ReadWorkspaceFile = (
  relPath: string,
  root: string | null,
) => Promise<{ ok: boolean; status: number; data: any }>;

/** How a save ended. Only "saved" and "unchanged" mean the disk has the text. */
export type SaveResult = "saved" | "unchanged" | "conflict" | "failed";

type UnsavedPrompt = { paths: string[]; settle: (choice: "save" | "discard" | "cancel") => void };

const nameOf = (path: string) => path.split(/[\\/]/).pop() || path;

/** State whose latest value is also readable right away, from async work that outlives a render. */
function useLiveState<T>(initial: T) {
  const [state, setState] = useState(initial);
  const ref = useRef(initial);
  const set: Setter<T> = useCallback((action) => {
    const next = typeof action === "function" ? (action as (prev: T) => T)(ref.current) : action;
    if (Object.is(next, ref.current)) return;
    ref.current = next;
    setState(next);
  }, []);
  return [state, set, ref] as const;
}

// ── LSP cross-file rename / refactor support ───────────────────────────────
// When a language server returns a WorkspaceEdit spanning multiple files
// (e.g. F2 rename), apply each file's edits to its buffer (loading from
// disk first if the file isn't already open) and open the affected files
// as tabs so the user sees the changes.
function positionToOffset(text: string, pos: LspPosition): number {
  // Walk lines until reaching pos.line. Each newline (\n) counts as 1 char.
  // LSP uses UTF-16 code units for `character`; JS strings are UTF-16, so a
  // direct slice is correct for the common case (no astral-plane fixups).
  let line = 0;
  let i = 0;
  while (line < pos.line && i < text.length) {
    const nl = text.indexOf("\n", i);
    if (nl < 0) return text.length;
    i = nl + 1;
    line++;
  }
  return Math.min(i + pos.character, text.length);
}

function applyEditsToText(text: string, edits: LspTextEdit[]): string {
  // Sort by start position DESCENDING so earlier offsets remain valid as we
  // splice later ranges first.
  const sorted = [...edits].sort((a, b) => {
    if (a.range.start.line !== b.range.start.line) return b.range.start.line - a.range.start.line;
    return b.range.start.character - a.range.start.character;
  });
  let next = text;
  for (const e of sorted) {
    const start = positionToOffset(next, e.range.start);
    const end = positionToOffset(next, e.range.end);
    next = next.slice(0, start) + e.newText + next.slice(end);
  }
  return next;
}

interface EditorTabsArgs {
  workspaceRoot: string | null;
  workspaceFiles: WorkspaceFile[];
  readWorkspaceFile: ReadWorkspaceFile;
  loadWorkspaceFiles: (rootHint?: string) => Promise<void>;
}

/**
 * The agent's editor: open tabs, file buffers, opening / closing / reordering
 * tabs, saving, LSP workspace edits, and keeping buffers in step with the
 * files on disk (the workspace watcher and its "changed on disk" conflict).
 */
export function useEditorTabs({ workspaceRoot, workspaceFiles, readWorkspaceFile, loadWorkspaceFiles }: EditorTabsArgs) {
  // ─── Multi-tab editor state ─────────────────────────────────────────────────
  const [openTabs, setOpenTabs, openTabsRef] = useLiveState<EditorTab[]>([]);
  const [activeTabIndex, setActiveTabIndex, activeTabIndexRef] = useLiveState<number>(-1);
  const [fileBuffers, setFileBuffers, fileBuffersRef] = useLiveState<Map<string, FileBuffer>>(new Map());
  // Bumped when another conversation's tabs are swapped in: a read or save that
  // was still running then must not touch the new conversation's buffers.
  const editorEpochRef = useRef(0);
  const [unsavedPrompt, setUnsavedPrompt] = useState<UnsavedPrompt | null>(null);

  // Derived state — backward compat with existing handlers
  const activeTab = activeTabIndex >= 0 && activeTabIndex < openTabs.length ? openTabs[activeTabIndex] : null;
  const activeFilePath = activeTab?.kind === "file" ? activeTab.path : null;
  const activeBuffer = activeFilePath ? fileBuffers.get(activeFilePath) : null;

  const workspaceRootRef = useRef(workspaceRoot);
  workspaceRootRef.current = workspaceRoot;

  const watchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingWatchPathsRef = useRef<Set<string>>(new Set());
  const [diskConflictPath, setDiskConflictPath] = useState<string | null>(null);

  /** Changes one buffer, if it's still there. */
  function patchBuffer(path: string, change: (buf: FileBuffer) => FileBuffer) {
    setFileBuffers((prev) => {
      const buf = prev.get(path);
      const next = buf && change(buf);
      return !next || next === buf ? prev : new Map(prev).set(path, next);
    });
  }

  /** Reads a buffer's file into it, unless the user has edits there. */
  async function loadBuffer(path: string) {
    const start = fileBuffersRef.current.get(path);
    if (!start || (start.dirty && !start.loading)) return;
    const epoch = editorEpochRef.current;
    const root = start.root ?? null;
    let error: string | undefined;
    let data: any = null;
    try {
      const res = await readWorkspaceFile(path, root);
      data = res.data;
      if (!res.ok) error = `${res.status}: ${data?.error ?? "request failed"}`;
      else if (typeof data?.content !== "string") error = data?.error ?? "no content in response";
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
    if (epoch !== editorEpochRef.current) return;
    patchBuffer(path, (buf) => {
      if ((buf.dirty && !buf.loading) || !sameRoot(buf.root, root)) return buf;
      // Edited and saved while this read ran: what it read is the older text.
      if (!buf.loading && buf.version !== start.version) return buf;
      if (error !== undefined) {
        // A refresh that fails keeps the text on screen; a first load has none.
        return buf.loading ? { content: "", dirty: false, loading: false, error, root, version: UNKNOWN_VERSION } : buf;
      }
      if (!buf.loading && !buf.error && buf.version === data.version && buf.content === data.content) return buf;
      return {
        content: data.content,
        dirty: false,
        loading: false,
        root,
        version: data.version,
        ...(data.editable === false ? { editable: false } : {}),
      };
    });
  }

  /** The file changed on disk: show the new text, or ask when there are edits it would replace. */
  function refreshFileBuffer(rawPath: string, root: string | null = workspaceRoot) {
    const path = toRelativePath(rawPath, root);
    const buf = fileBuffersRef.current.get(path);
    if (!buf || !sameRoot(buf.root, root)) return;
    if (buf.dirty) void checkForConflict(path);
    else void loadBuffer(path);
  }

  async function checkForConflict(path: string) {
    // Our own save also reports a change; let it finish and record its version.
    await savesRef.current.get(path);
    const buf = fileBuffersRef.current.get(path);
    if (!buf?.dirty) return;
    const epoch = editorEpochRef.current;
    const { ok, data } = await readWorkspaceFile(path, buf.root ?? null).catch(() => ({ ok: false, data: null as any }));
    if (!ok || epoch !== editorEpochRef.current) return;
    const now = fileBuffersRef.current.get(path);
    if (now?.dirty && now.version !== data.version && now.content !== data.content) setDiskConflictPath(path);
  }

  /**
   * Shows a conversation's own tabs and unsaved edits. Everything else is read
   * from disk again by reloadOpenFiles once its folder is open.
   */
  function restoreEditor(
    saved: { openTabs: EditorTab[]; activeTabIndex: number; fileBuffers: ReadonlyMap<string, FileBuffer> } | null,
    root: string | null,
  ) {
    editorEpochRef.current += 1;
    unsavedPromptRef.current?.settle("cancel");
    setDiskConflictPath(null);
    const tabs = saved?.openTabs ?? [];
    setOpenTabs(tabs);
    setActiveTabIndex(Math.min(saved?.activeTabIndex ?? -1, tabs.length - 1));
    setFileBuffers(withLoadingBuffers(tabs, saved?.fileBuffers ?? new Map(), root));
  }

  function reloadOpenFiles(root: string) {
    for (const [path, buf] of fileBuffersRef.current) {
      // Buffers from before folders were recorded belong to the conversation's own.
      if (!buf.dirty || buf.root == null) patchBuffer(path, (b) => ({ ...b, root }));
      if (!buf.dirty) void loadBuffer(path);
    }
  }

  const updateActiveTabScroll = useCallback((scrollTop: number) => {
    setOpenTabs((prevTabs) => {
      const idx = activeTabIndex;
      if (idx < 0 || idx >= prevTabs.length) return prevTabs;
      const tab = prevTabs[idx];
      if (tab.kind !== "file") return prevTabs;
      const prevTop = tab.scrollTop ?? 0;
      if (Math.abs(prevTop - scrollTop) < 8) return prevTabs;
      return prevTabs.map((t, i) =>
        i === idx && t.kind === "file" ? { ...t, scrollTop } : t,
      );
    });
  }, [activeTabIndex]);

  // Latest file list and loader, for the watcher callback below (which is
  // created once per workspace and would otherwise see stale values).
  const workspaceFilesRef = useRef(workspaceFiles);
  workspaceFilesRef.current = workspaceFiles;
  const loadWorkspaceFilesRef = useRef(loadWorkspaceFiles);
  loadWorkspaceFilesRef.current = loadWorkspaceFiles;

  const refreshFileBufferRef = useRef(refreshFileBuffer);
  refreshFileBufferRef.current = refreshFileBuffer;

  const flushPendingWatchPaths = useCallback(() => {
    const root = workspaceRoot;
    if (!root) return;
    const paths = [...pendingWatchPathsRef.current];
    pendingWatchPathsRef.current.clear();
    // A path the tree doesn't know yet means something was created outside
    // the editor (Mini Me's builds, a terminal, another app): refresh the tree.
    const known = new Set(workspaceFilesRef.current.map((f) => f.path));
    if (paths.some((p) => !known.has(p))) {
      loadWorkspaceFilesRef.current(root).catch(() => {});
    }
    const open = [...fileBuffersRef.current.keys()];
    for (const p of paths) {
      const path = open.find((k) => k.replace(/\\/g, "/") === p);
      if (path) refreshFileBufferRef.current(path, root);
    }
  }, [workspaceRoot]);

  useEffect(() => {
    type Bridge = {
      workspaceWatchStart?: (r: string) => Promise<{ ok?: boolean }>;
      workspaceWatchStop?: () => Promise<void>;
      onWorkspaceFileEvent?: (cb: (data: { relPath?: string }) => void) => () => void;
    };
    const el =
      typeof window !== "undefined"
        ? (window as unknown as { marvenElectron?: Bridge }).marvenElectron
        : null;
    if (!workspaceRoot) {
      void el?.workspaceWatchStop?.();
      return;
    }
    if (!el?.workspaceWatchStart || !el.onWorkspaceFileEvent) return;
    void el.workspaceWatchStart(workspaceRoot);
    const unsub = el.onWorkspaceFileEvent((data) => {
      const rel = (data?.relPath ?? "").replace(/\\/g, "/");
      if (!rel) return;
      pendingWatchPathsRef.current.add(rel);
      if (watchDebounceRef.current) clearTimeout(watchDebounceRef.current);
      watchDebounceRef.current = setTimeout(() => {
        watchDebounceRef.current = null;
        flushPendingWatchPaths();
      }, 220);
    });
    return () => {
      if (watchDebounceRef.current) clearTimeout(watchDebounceRef.current);
      pendingWatchPathsRef.current.clear();
      unsub();
      void el.workspaceWatchStop?.();
    };
  }, [workspaceRoot, flushPendingWatchPaths]);

  function openFileTab(rawPath: string) {
    const root = workspaceRoot;
    const path = toRelativePath(rawPath, root);
    const existingIdx = openTabsRef.current.findIndex((t) => t.kind === "file" && t.path === path);
    if (existingIdx >= 0) {
      setActiveTabIndex(existingIdx);
    } else {
      setOpenTabs((prev) => [...prev, { kind: "file" as const, path }]);
      setActiveTabIndex(openTabsRef.current.length - 1);
    }
    if (!fileBuffersRef.current.has(path)) {
      setFileBuffers((prev) => new Map(prev).set(path, { content: "", dirty: false, loading: true, root }));
    }
    // Also for a file that was already open: it may have changed since.
    void loadBuffer(path);
  }

  async function handleApplyWorkspaceEdit(edit: LspWorkspaceEdit): Promise<void> {
    if (!workspaceRoot) return;
    // Flatten both LspWorkspaceEdit shapes into (uri, edits) tuples.
    const groups: Array<{ uri: string; edits: LspTextEdit[] }> = [];
    if (edit.changes) {
      for (const [uri, edits] of Object.entries(edit.changes)) {
        groups.push({ uri, edits });
      }
    }
    if (edit.documentChanges) {
      for (const dc of edit.documentChanges) {
        groups.push({ uri: dc.textDocument.uri, edits: dc.edits });
      }
    }
    if (groups.length === 0) return;

    const newlyOpened: string[] = [];

    for (const { uri, edits } of groups) {
      // LSP URIs are file://… ; convert to absolute path, then to workspace-relative.
      const absPath = decodeURIComponent(uri.replace(/^file:\/\//, ""));
      const relPath = toRelativePath(absPath, workspaceRoot);

      // Pull current content from the open buffer; otherwise read from disk.
      let current: string;
      let base: FileBuffer;
      const buffered = fileBuffersRef.current.get(relPath);
      if (buffered && !buffered.loading && !buffered.error) {
        current = buffered.content;
        base = buffered;
      } else {
        const res = await readWorkspaceFile(relPath, workspaceRoot);
        if (!res.ok || typeof res.data?.content !== "string") {
          console.error("[applyWorkspaceEdit] failed to read", relPath, res.status);
          continue;
        }
        current = res.data.content;
        base = { content: current, dirty: false, loading: false, root: workspaceRoot, version: res.data.version };
      }

      const next = applyEditsToText(current, edits);
      if (next === current) continue;

      setFileBuffers((prev) => {
        const map = new Map(prev);
        map.set(relPath, { ...base, content: next, dirty: true });
        return map;
      });

      // Track files we need to open as tabs so the user sees the edits.
      if (!openTabs.some((t) => t.kind === "file" && t.path === relPath) && !newlyOpened.includes(relPath)) {
        newlyOpened.push(relPath);
      }
    }

    // Open any newly affected files as tabs (in batch — avoid one re-render per file).
    if (newlyOpened.length > 0) {
      setOpenTabs((prev) => [...prev, ...newlyOpened.map((path) => ({ kind: "file" as const, path }))]);
    }
  }

  function openSettingsTab() {
    const existingIdx = openTabs.findIndex((t) => t.kind === "settings");
    if (existingIdx >= 0) {
      setActiveTabIndex(existingIdx);
      return;
    }
    const newIndex = openTabs.length;
    setOpenTabs((prev) => [...prev, { kind: "settings" as const }]);
    setActiveTabIndex(newIndex);
  }

  function openRestTab() {
    const request = createRestRequest();
    const newIndex = openTabs.length;
    setOpenTabs((prev) => [...prev, { kind: "rest" as const, requestId: request.id }]);
    setActiveTabIndex(newIndex);
  }

  function openPreviewTab(url: string) {
    const existingIdx = openTabs.findIndex((t) => t.kind === "preview");
    if (existingIdx >= 0) {
      // Update URL of the existing preview tab and activate it
      setOpenTabs((prev) => prev.map((t, i) => i === existingIdx ? { kind: "preview" as const, url } : t));
      setActiveTabIndex(existingIdx);
      return;
    }
    const newIndex = openTabs.length;
    setOpenTabs((prev) => [...prev, { kind: "preview" as const, url }]);
    setActiveTabIndex(newIndex);
  }

  /** Removes a tab and its buffer, unsaved edits included: ask first (closeTab does). */
  function removeTab(tab: EditorTab) {
    const index = openTabsRef.current.indexOf(tab);
    if (index < 0) return;
    setOpenTabs((prev) => prev.filter((_, i) => i !== index));
    const newLength = openTabsRef.current.length;
    setActiveTabIndex((curIdx) => {
      if (newLength <= 0) return -1;
      if (index < curIdx) return curIdx - 1;
      if (index === curIdx) return Math.min(curIdx, newLength - 1);
      return curIdx;
    });
    if (tab.kind === "file") {
      setFileBuffers((prev) => {
        const next = new Map(prev);
        next.delete(tab.path);
        return next;
      });
    }
  }

  async function closeTab(index: number) {
    const tab = openTabsRef.current[index];
    if (!tab) return;
    if (tab.kind === "file" && !(await confirmUnsaved([tab.path]))) return;
    // The tab object may have been replaced meanwhile (its scroll position is kept on it).
    const now = tab.kind === "file"
      ? openTabsRef.current.find((t) => t.kind === "file" && t.path === tab.path)
      : tab;
    if (now) removeTab(now);
  }

  // ─── Unsaved edits ──────────────────────────────────────────────────────────
  const unsavedPromptRef = useRef<UnsavedPrompt | null>(null);

  /** Settles unsaved edits before they'd be dropped. True when it's fine to go on. */
  async function confirmUnsaved(paths: string[]): Promise<boolean> {
    const unsaved = paths.filter((p) => fileBuffersRef.current.get(p)?.dirty);
    if (unsaved.length === 0) return true;
    const epoch = editorEpochRef.current;
    unsavedPromptRef.current?.settle("cancel");
    const choice = await new Promise<"save" | "discard" | "cancel">((resolve) => {
      const prompt: UnsavedPrompt = {
        paths: unsaved,
        settle: (answer) => {
          unsavedPromptRef.current = null;
          setUnsavedPrompt(null);
          resolve(answer);
        },
      };
      unsavedPromptRef.current = prompt;
      setUnsavedPrompt(prompt);
    });
    if (choice === "cancel" || epoch !== editorEpochRef.current) return false;
    if (choice === "discard") return true;
    for (const path of unsaved) {
      const result = await saveFile(path);
      if (result === "conflict" || result === "failed") return false;
    }
    // Typed in while it was being saved: not on disk, so don't close it.
    return epoch === editorEpochRef.current && !unsaved.some((p) => fileBuffersRef.current.get(p)?.dirty);
  }

  /** For opening another folder: see FolderChangeGuard. */
  const confirmLeaveFolder = () => confirmUnsaved([...fileBuffersRef.current.keys()]);

  function closeFileTabs() {
    for (const tab of openTabsRef.current) {
      if (tab.kind === "file") removeTab(tab);
    }
    setFileBuffers(new Map());
    setDiskConflictPath(null);
  }

  function reorderTabs(fromIndex: number, toIndex: number) {
    if (
      fromIndex === toIndex ||
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= openTabs.length ||
      toIndex >= openTabs.length
    ) {
      return;
    }
    setOpenTabs((prev) => {
      const next = [...prev];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next;
    });
    setActiveTabIndex((curIdx) => {
      if (curIdx === fromIndex) return toIndex;
      if (fromIndex < curIdx && toIndex >= curIdx) return curIdx - 1;
      if (fromIndex > curIdx && toIndex <= curIdx) return curIdx + 1;
      return curIdx;
    });
  }

  // Saves run one at a time per file: a second ⌘S waits for the first, so it
  // compares against the version that one wrote.
  const savesRef = useRef<Map<string, Promise<SaveResult>>>(new Map());

  function saveFile(path: string): Promise<SaveResult> {
    const before = savesRef.current.get(path) ?? Promise.resolve();
    const save: Promise<SaveResult> = before.then(() => writeBuffer(path)).finally(() => {
      if (savesRef.current.get(path) === save) savesRef.current.delete(path);
    });
    savesRef.current.set(path, save);
    return save;
  }

  function saveFailed(path: string, reason: string): SaveResult {
    showNotice({ tone: "error", text: i18n.t("unsaved.saveFailed", { file: nameOf(path), reason }) });
    return "failed";
  }

  async function writeBuffer(path: string): Promise<SaveResult> {
    const buf = fileBuffersRef.current.get(path);
    // Nothing of the user's to write. A file that is still loading has no text
    // yet, and saving it would empty the file.
    if (!buf || buf.loading || !buf.dirty) return "unchanged";
    if (buf.editable === false) {
      showNotice({ tone: "error", text: i18n.t("unsaved.notText", { file: nameOf(path) }) });
      return "failed";
    }
    const root = buf.root ?? null;
    if (!root) return saveFailed(path, i18n.t("unsaved.noFolder"));
    const epoch = editorEpochRef.current;

    // Format-on-save — only for known languages, and only if the user hasn't
    // disabled it via Settings → General. Falls back to the original content
    // if Prettier throws (syntax error, etc.).
    let content = buf.content;
    const ext = path.split(".").pop()?.toLowerCase() ?? "";
    if (getFormatOnSave() && isFormattable(ext)) {
      content = await formatBeforeSave(content, ext);
    }

    let res: Response;
    let data: any;
    try {
      const put = () => fetch("/api/workspace/files", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path, content, root, baseVersion: buf.version ?? UNKNOWN_VERSION }),
      });
      res = await put();
      if (res.status === 403 && sameRoot(root, workspaceRootRef.current)) {
        // The server forgot the open folder (it restarted): announce it again,
        // like reads do.
        await fetch("/api/workspace/files", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ root }),
        });
        res = await put();
      }
      data = await res.json().catch(() => ({}));
    } catch {
      return saveFailed(path, i18n.t("unsaved.saveUnreachable"));
    }
    if (res.status === 409) {
      if (epoch === editorEpochRef.current) setDiskConflictPath(path);
      return "conflict";
    }
    if (!res.ok) return saveFailed(path, data?.error ?? `error ${res.status}`);

    if (epoch === editorEpochRef.current) {
      patchBuffer(path, (now) => {
        if (!sameRoot(now.root, root)) return now;
        const saved = { ...now, version: data.version, error: undefined };
        // Anything typed while the save ran stays, and stays unsaved.
        return now.content === buf.content ? { ...saved, content, dirty: false } : saved;
      });
    }
    loadWorkspaceFilesRef.current().catch(() => {});

    // Fire-and-forget incremental index update — the route is a no-op if
    // indexing is disabled, and we don't want save latency to depend on it.
    fetch("/api/index/update-file", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceRoot: root, path }),
    }).catch(() => {});
    return "saved";
  }

  async function saveAgentFile(): Promise<void> {
    const tab = openTabsRef.current[activeTabIndexRef.current];
    if (tab?.kind === "file") await saveFile(tab.path);
  }

  /** The editor's text changed: mark the active file's buffer dirty with it. */
  function updateActiveFileContent(value: string) {
    if (!activeFilePath) return;
    patchBuffer(activeFilePath, (buf) =>
      buf.loading || buf.content === value ? buf : { ...buf, content: value, dirty: true });
  }

  /** Take the file on disk, giving up the edits. If it can't be read, they stay. */
  async function handleDiskConflictReload() {
    const path = diskConflictPath;
    setDiskConflictPath(null);
    const buf = path ? fileBuffersRef.current.get(path) : null;
    if (!path || !buf) return;
    const epoch = editorEpochRef.current;
    const { ok, data } = await readWorkspaceFile(path, buf.root ?? null).catch(() => ({ ok: false, data: null as any }));
    if (epoch !== editorEpochRef.current) return;
    if (!ok) {
      showNotice({ tone: "error", text: i18n.t("unsaved.reloadFailed", { file: nameOf(path) }) });
      return;
    }
    patchBuffer(path, (now) => ({ ...now, content: data.content, version: data.version, dirty: false, error: undefined }));
  }

  /** Keep the editor's text: from here on it counts as based on the file as it is now. */
  async function handleDiskConflictKeep() {
    const path = diskConflictPath;
    setDiskConflictPath(null);
    const buf = path ? fileBuffersRef.current.get(path) : null;
    if (!path || !buf) return;
    const epoch = editorEpochRef.current;
    const { ok, data } = await readWorkspaceFile(path, buf.root ?? null).catch(() => ({ ok: false, data: null as any }));
    if (ok && epoch === editorEpochRef.current) patchBuffer(path, (now) => ({ ...now, version: data.version }));
  }

  return {
    openTabs,
    activeTabIndex,
    setActiveTabIndex,
    fileBuffers,
    restoreEditor,
    reloadOpenFiles,
    activeFilePath,
    activeBuffer,
    workspaceFilesRef,
    refreshFileBuffer,
    updateActiveTabScroll,
    openFileTab,
    handleApplyWorkspaceEdit,
    openSettingsTab,
    openRestTab,
    openPreviewTab,
    closeTab,
    reorderTabs,
    saveAgentFile,
    updateActiveFileContent,
    unsavedPrompt,
    confirmLeaveFolder,
    closeFileTabs,
    diskConflictPath,
    handleDiskConflictReload,
    handleDiskConflictKeep,
  };
}
