import { useEffect, useRef, useState, type MutableRefObject } from "react";
import type { Conversation, ConversationMode, WorkspaceFile } from "@/types";
import i18n from "@/lib/i18n";
import { sameRoot } from "@/lib/editorBuffers";
import { showNotice } from "@/lib/notices";
import type { Setter } from "./chatHelpers";

/** What the editor does when the user opens another folder. */
export interface FolderChangeGuard {
  /** Settles unsaved edits; false when the user would rather stay. */
  confirmLeave: () => Promise<boolean>;
  /** Closes the previous folder's files. */
  closeFiles: () => void;
}

interface WorkspaceFolderArgs {
  activeConversationId: string | null;
  activeMode: ConversationMode;
  setConversations: Setter<Conversation[]>;
  /** Filled in by the page once the editor exists (it needs this hook's folder). */
  folderChangeGuardRef: MutableRefObject<FolderChangeGuard | null>;
}

const SLOW_FOLDER_MS = 250;

/** Registers a folder with the server and makes it the active one; null closes it. */
async function announceFolder(root: string | null): Promise<{ ok: boolean; root: string | null }> {
  try {
    const res = await fetch("/api/workspace/files", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ root }),
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, root: typeof data?.root === "string" ? data.root : root };
  } catch {
    return { ok: false, root };
  }
}

/**
 * The agent's workspace folder: which folder is open, its file list, recent
 * folders, opening one (dialog or typed path), reading files from it, and
 * reindexing it when it changes.
 */
export function useWorkspaceFolder({ activeConversationId, activeMode, setConversations, folderChangeGuardRef }: WorkspaceFolderArgs) {
  // ─── Agent workspace ────────────────────────────────────────────────────────
  const [workspaceFiles, setWorkspaceFiles] = useState<WorkspaceFile[]>([]);
  const [workspaceRoot, setWorkspaceRoot] = useState<string | null>(null);
  const workspaceRootRef = useRef(workspaceRoot);
  workspaceRootRef.current = workspaceRoot;
  // Bumped by every folder change, so one that finishes late (a slow disk, a
  // quick switch between agents) can't replace the folder chosen after it.
  const folderChangeRef = useRef(0);
  const [recentWorkspaces, setRecentWorkspaces] = useState<string[]>(() => {
    if (typeof window === "undefined") return [];
    try { return JSON.parse(localStorage.getItem("marven-recent-workspaces") ?? "[]"); }
    catch { return []; }
  });
  // ─── Codebase indexing: trigger a reindex when the workspace changes ──────
  // The indexer now lives in Next.js API routes (lib/index/* runs server-side),
  // not in the Electron main process. We honor the `codebaseIndexEnabled`
  // setting before kicking off a run.
  useEffect(() => {
    if (!workspaceRoot) return;
    const electron = (typeof window !== "undefined"
      ? (window as any).marvenElectron
      : null);
    let cancelled = false;
    (async () => {
      let enabled = true;
      if (electron?.getSettings) {
        try {
          const s = await electron.getSettings();
          if (typeof s?.codebaseIndexEnabled === "boolean") enabled = s.codebaseIndexEnabled;
        } catch {
          /* default to enabled */
        }
      }
      if (cancelled || !enabled) return;
      try {
        const runFull = () =>
          fetch("/api/index/run-full", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ workspaceRoot, stream: false }),
          });
        const res = await runFull();
        // The index routes only serve folders the server knows were opened. On
        // startup this can run before the restored folder is re-announced.
        if (res.status === 403 && !cancelled) {
          await announceFolder(workspaceRoot);
          if (!cancelled) await runFull();
        }
      } catch {
        /* indexer unavailable — non-fatal */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [workspaceRoot]);

  const [folderInputVisible, setFolderInputVisible] = useState(false);
  const [folderInputValue, setFolderInputValue] = useState("");

  // POST /api/workspace/files (file read) with auto-recovery if the server has
  // forgotten the workspace root. Re-PATCHes the known client root once and
  // retries. Returns { ok, status, data } from the (possibly second) attempt.
  async function readWorkspaceFile(relPath: string, root: string | null) {
    const doRead = async () => {
      const r = await fetch("/api/workspace/files", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: relPath, ...(root ? { root } : {}) }),
      });
      const d = await r.json().catch(() => ({}));
      return { ok: r.ok, status: r.status, data: d };
    };
    const first = await doRead();
    if (first.ok) return first;
    const recoverableRoot = root ?? workspaceRoot;
    if (recoverableRoot && first.data?.error && /workspace/i.test(first.data.error)) {
      await announceFolder(recoverableRoot);
      return doRead();
    }
    return first;
  }

  // Lists the open folder's files. Asks for that folder by name: the server's
  // active one can belong to another window (Mini Me's builds).
  async function loadWorkspaceFiles(rootHint?: string) {
    const root = rootHint ?? workspaceRootRef.current;
    if (!root) return;
    const change = folderChangeRef.current;
    const list = () => fetch(`/api/workspace/files?${new URLSearchParams({ root })}`);
    let res = await list();
    // The server forgot the folder (a restart, a dev-mode hot reload).
    if (res.status === 403 && (await announceFolder(root)).ok) res = await list();
    if (!res.ok) return;
    const data = await res.json();
    if (change === folderChangeRef.current) setWorkspaceFiles(data.files ?? []);
  }

  function folderFailed(folderPath: string) {
    showNotice({ tone: "error", text: i18n.t("unsaved.folderFailed", { folder: folderPath }) });
  }

  /** The user picked a folder: settle unsaved edits, then swap folder, files and tabs together. */
  async function openWorkspaceFolder(folderPath: string) {
    const guard = folderChangeGuardRef.current;
    const leaving = !sameRoot(folderPath, workspaceRootRef.current);
    if (leaving && guard && !(await guard.confirmLeave())) return;
    const change = ++folderChangeRef.current;
    const opened = await announceFolder(folderPath);
    if (change !== folderChangeRef.current) return;
    if (!opened.ok || !opened.root) {
      folderFailed(folderPath);
      return;
    }
    const root = opened.root;
    if (!sameRoot(root, workspaceRootRef.current)) {
      guard?.closeFiles();
      setWorkspaceFiles([]);
    }
    setWorkspaceRoot(root);
    setRecentWorkspaces((prev) => {
      const next = [root, ...prev.filter((p) => p !== root)].slice(0, 25);
      try { localStorage.setItem("marven-recent-workspaces", JSON.stringify(next)); } catch {}
      return next;
    });
    // Persist the folder choice to the active agent conversation so it
    // re-opens automatically next time the user switches back.
    if (activeConversationId && activeMode === "agent") {
      setConversations((prev) =>
        prev.map((c) => (c.id === activeConversationId ? { ...c, workspaceRoot: root } : c))
      );
    }
    await loadWorkspaceFiles(root);
  }

  /**
   * Another agent conversation was opened: show its folder, or none. A folder
   * that's gone closes the previous one too, so nothing reads, writes or runs
   * in the wrong project. Returns the folder once it's open.
   */
  async function restoreWorkspaceFolder(folderPath: string | null): Promise<string | null> {
    const change = ++folderChangeRef.current;
    const close = () => {
      if (change !== folderChangeRef.current) return;
      setWorkspaceRoot(null);
      setWorkspaceFiles([]);
    };
    if (!folderPath) close();
    // Normally the next folder is open within milliseconds, so the previous one
    // stays up to avoid a flicker, but not while waiting for a slow disk.
    const slow = setTimeout(() => {
      if (!sameRoot(folderPath, workspaceRootRef.current)) close();
    }, SLOW_FOLDER_MS);
    const opened = await announceFolder(folderPath);
    clearTimeout(slow);
    if (change !== folderChangeRef.current || !folderPath) return null;
    if (!opened.ok || !opened.root) {
      close();
      folderFailed(folderPath);
      await announceFolder(null);
      return null;
    }
    setWorkspaceRoot(opened.root);
    await loadWorkspaceFiles(opened.root).catch(() => {});
    return change === folderChangeRef.current ? opened.root : null;
  }

  function handleOpenFolder() {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const electron = (window as any).marvenElectron;
    if (electron?.openFolderDialog) {
      electron.openFolderDialog().then((folderPath: string | null) => {
        if (folderPath) openWorkspaceFolder(folderPath);
      });
    } else {
      setFolderInputValue("");
      setFolderInputVisible(true);
    }
  }

  function handleFolderInputSubmit() {
    const p = folderInputValue.trim();
    if (p) openWorkspaceFolder(p);
    setFolderInputVisible(false);
  }

  return {
    workspaceFiles,
    workspaceRoot,
    recentWorkspaces,
    readWorkspaceFile,
    loadWorkspaceFiles,
    openWorkspaceFolder,
    restoreWorkspaceFolder,
    handleOpenFolder,
    folderInputVisible,
    setFolderInputVisible,
    folderInputValue,
    setFolderInputValue,
    handleFolderInputSubmit,
  };
}
