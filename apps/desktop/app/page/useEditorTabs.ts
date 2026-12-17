import { useCallback, useEffect, useRef, useState } from "react";
import type { EditorTab, LspPosition, LspTextEdit, LspWorkspaceEdit, WorkspaceFile } from "@/types";
import { formatBeforeSave, getFormatOnSave, isFormattable } from "@/lib/formatOnSave";
import { createRestRequest } from "@/lib/restStorage";

/** One open file's text in the editor. */
export type FileBuffer = { content: string; dirty: boolean; loading: boolean; error?: string };

type ReadWorkspaceFile = (
  relPath: string,
  root: string | null,
) => Promise<{ ok: boolean; status: number; data: any }>;

export function toRelativePath(p: string, root: string | null): string {
  if (!root) return p;
  if (p.startsWith(root)) {
    return p.slice(root.length).replace(/^\/+/, "");
  }
  return p;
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
  const [openTabs, setOpenTabs] = useState<EditorTab[]>([]);
  const [activeTabIndex, setActiveTabIndex] = useState<number>(-1);
  const [fileBuffers, setFileBuffers] = useState<Map<string, FileBuffer>>(new Map());

  // Derived state — backward compat with existing handlers
  const activeTab = activeTabIndex >= 0 && activeTabIndex < openTabs.length ? openTabs[activeTabIndex] : null;
  const activeFilePath = activeTab?.kind === "file" ? activeTab.path : null;
  const activeBuffer = activeFilePath ? fileBuffers.get(activeFilePath) : null;

  const watchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingWatchPathsRef = useRef<Set<string>>(new Set());
  const ignoreWorkspaceEventsRef = useRef<Set<string>>(new Set());
  const [diskConflictPath, setDiskConflictPath] = useState<string | null>(null);

  function refreshFileBuffer(rawPath: string, root: string | null = workspaceRoot) {
    const rel = toRelativePath(rawPath, root);
    const basename = rawPath.split("/").filter(Boolean).pop() ?? rawPath;
    readWorkspaceFile(rel, root)
      .then(({ ok, data }) => {
        if (!ok || typeof data?.content !== "string") return;
        setFileBuffers((prev) => {
          const existing =
            prev.get(rel) ?? prev.get(rawPath) ?? prev.get(basename) ?? null;
          if (!existing) return prev;
          if (existing.dirty) return prev;
          const next = new Map(prev);
          const fresh = { content: data.content, dirty: false, loading: false };
          next.set(rel, fresh);
          if (rawPath !== rel) next.set(rawPath, fresh);
          if (basename !== rel && basename !== rawPath) next.set(basename, fresh);
          return next;
        });
      })
      .catch(() => {});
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

  const flushPendingWatchPaths = useCallback(() => {
    const root = workspaceRoot;
    if (!root) return;
    const paths = [...pendingWatchPathsRef.current];
    pendingWatchPathsRef.current.clear();
    // A path the tree doesn't know yet means something was created outside
    // the editor (Mini Me's builds, a terminal, another app): refresh the tree.
    const known = new Set(workspaceFilesRef.current.map((f) => f.path));
    if (paths.some((p) => !known.has(p.replace(/\\/g, "/")) && !ignoreWorkspaceEventsRef.current.has(p.replace(/\\/g, "/")))) {
      loadWorkspaceFilesRef.current(root).catch(() => {});
    }
    for (const relRaw of paths) {
      const norm = relRaw.replace(/\\/g, "/");
      if (ignoreWorkspaceEventsRef.current.has(norm)) continue;
      setFileBuffers((prev) => {
        const keys = [...prev.keys()];
        const matchKey =
          keys.find((k) => k === norm || k.endsWith("/" + norm)) ??
          keys.find((k) => toRelativePath(k, root) === norm);
        if (!matchKey) return prev;
        const buf = prev.get(matchKey);
        if (buf?.dirty) {
          Promise.resolve().then(() => setDiskConflictPath(matchKey));
        } else {
          Promise.resolve().then(() => refreshFileBuffer(matchKey, root));
        }
        return prev;
      });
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
    const path = workspaceRoot && rawPath.startsWith(workspaceRoot)
      ? rawPath.slice(workspaceRoot.length).replace(/^\/+/, "")
      : rawPath;
    // If already open, just activate
    const existingIdx = openTabs.findIndex((t) => t.kind === "file" && t.path === path);
    if (existingIdx >= 0) {
      setActiveTabIndex(existingIdx);
      return;
    }
    // Append + activate. Avoid calling another setter inside an updater (anti-pattern
    // that breaks under strict-mode double-render). Compute the new length from the
    // current snapshot before queuing the updates.
    const newIndex = openTabs.length;
    console.log("[openFileTab] opening", path, "as tab", newIndex);
    setOpenTabs((prev) => [...prev, { kind: "file" as const, path }]);
    setActiveTabIndex(newIndex);
    // Mark loading and fetch
    setFileBuffers((prev) => {
      const next = new Map(prev);
      next.set(path, { content: "", dirty: false, loading: true });
      return next;
    });
    readWorkspaceFile(path, workspaceRoot)
      .then(({ ok, status, data }) => {
        const errorMsg = !ok
          ? `${status}: ${data?.error ?? "request failed"}`
          : (typeof data?.content !== "string" ? (data?.error ?? "no content in response") : null);
        setFileBuffers((prev) => {
          const next = new Map(prev);
          const existing = next.get(path);
          // Apply the load result when:
          //   - no buffer exists yet
          //   - the buffer is still in loading state (any "dirty" was spurious,
          //     set by the editor reflecting our own placeholder content)
          //   - the user hasn't actually started editing (dirty=false)
          if (!existing || existing.loading || !existing.dirty) {
            next.set(path, {
              content: typeof data?.content === "string" ? data.content : "",
              dirty: false,
              loading: false,
              error: errorMsg ?? undefined,
            });
          }
          return next;
        });
      })
      .catch((err) => {
        setFileBuffers((prev) => {
          const next = new Map(prev);
          next.set(path, { content: "", dirty: false, loading: false, error: err instanceof Error ? err.message : String(err) });
          return next;
        });
      });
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
      const relPath = absPath.startsWith(workspaceRoot)
        ? absPath.slice(workspaceRoot.length).replace(/^\/+/, "")
        : absPath;

      // Pull current content from the open buffer; otherwise read from disk.
      let current: string;
      const buffered = fileBuffers.get(relPath)?.content;
      if (buffered !== undefined) {
        current = buffered;
      } else {
        const res = await readWorkspaceFile(relPath, workspaceRoot);
        if (!res.ok || typeof res.data?.content !== "string") {
          console.error("[applyWorkspaceEdit] failed to read", relPath, res.status);
          continue;
        }
        current = res.data.content;
      }

      const next = applyEditsToText(current, edits);
      if (next === current) continue;

      setFileBuffers((prev) => {
        const map = new Map(prev);
        map.set(relPath, { content: next, dirty: true, loading: false });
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

  function closeTab(index: number) {
    const closedTab = openTabs[index];
    setOpenTabs((prev) => prev.filter((_, i) => i !== index));
    const newLength = openTabs.length - 1;
    setActiveTabIndex((curIdx) => {
      if (newLength <= 0) return -1;
      if (index < curIdx) return curIdx - 1;
      if (index === curIdx) return Math.min(curIdx, newLength - 1);
      return curIdx;
    });
    // Free the in-memory buffer (all key aliases written by refreshFileBuffer)
    // unless it holds unsaved edits — otherwise long editing sessions
    // accumulate every opened file's full text.
    if (closedTab?.kind === "file") {
      const rel = toRelativePath(closedTab.path, workspaceRoot);
      const basename = closedTab.path.split("/").filter(Boolean).pop() ?? closedTab.path;
      setFileBuffers((prev) => {
        const buf =
          prev.get(rel) ?? prev.get(closedTab.path) ?? prev.get(basename) ?? null;
        if (!buf || buf.dirty) return prev;
        const next = new Map(prev);
        next.delete(rel);
        next.delete(closedTab.path);
        next.delete(basename);
        return next;
      });
    }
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

  async function saveAgentFile() {
    if (!activeFilePath || !activeBuffer) return;

    // Format-on-save — only for known languages, and only if the user hasn't
    // disabled it via Settings → General. Falls back to the original content
    // if Prettier throws (syntax error, etc.).
    let content = activeBuffer.content;
    const ext = activeFilePath.split(".").pop()?.toLowerCase() ?? "";
    if (getFormatOnSave() && isFormattable(ext)) {
      content = await formatBeforeSave(content, ext);
    }

    await fetch("/api/workspace/files", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        path: activeFilePath,
        content,
        ...(workspaceRoot ? { root: workspaceRoot } : {}),
      }),
    });

    setFileBuffers((prev) => {
      const next = new Map(prev);
      const existing = next.get(activeFilePath!);
      if (existing) next.set(activeFilePath!, { ...existing, content, dirty: false });
      return next;
    });
    await loadWorkspaceFiles();

    // Fire-and-forget incremental index update — the route is a no-op if
    // indexing is disabled, and we don't want save latency to depend on it.
    if (workspaceRoot && activeFilePath) {
      fetch("/api/index/update-file", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceRoot, path: activeFilePath }),
      }).catch(() => {});
    }
  }

  /** The editor's text changed: mark the active file's buffer dirty with it. */
  function updateActiveFileContent(value: string) {
    if (!activeFilePath) return;
    setFileBuffers((prev) => {
      const next = new Map(prev);
      const existing = next.get(activeFilePath) ?? { content: "", dirty: false, loading: false };
      next.set(activeFilePath, { content: value, dirty: true, loading: existing.loading });
      return next;
    });
  }

  async function handleDiskConflictReload() {
    const key = diskConflictPath;
    if (!key || !workspaceRoot) {
      setDiskConflictPath(null);
      return;
    }
    const rel = toRelativePath(key, workspaceRoot) || key;
    ignoreWorkspaceEventsRef.current.add(rel);
    setTimeout(() => {
      ignoreWorkspaceEventsRef.current.delete(rel);
    }, 1200);
    const { ok, data } = await readWorkspaceFile(rel, workspaceRoot);
    if (ok && typeof data?.content === "string") {
      setFileBuffers((prev) => {
        const next = new Map(prev);
        for (const k of prev.keys()) {
          if (k === key || k === rel || k.endsWith("/" + rel) || toRelativePath(k, workspaceRoot) === rel) {
            next.set(k, { content: data.content, dirty: false, loading: false });
          }
        }
        return next;
      });
    }
    setDiskConflictPath(null);
  }

  function handleDiskConflictKeep() {
    const key = diskConflictPath;
    if (key && workspaceRoot) {
      const rel = toRelativePath(key, workspaceRoot) || key;
      ignoreWorkspaceEventsRef.current.add(rel);
      setTimeout(() => ignoreWorkspaceEventsRef.current.delete(rel), 1000);
    }
    setDiskConflictPath(null);
  }

  return {
    openTabs,
    setOpenTabs,
    activeTabIndex,
    setActiveTabIndex,
    fileBuffers,
    setFileBuffers,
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
    diskConflictPath,
    handleDiskConflictReload,
    handleDiskConflictKeep,
  };
}
