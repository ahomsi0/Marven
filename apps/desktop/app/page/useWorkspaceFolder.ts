import { useEffect, useState } from "react";
import type { Conversation, ConversationMode, WorkspaceFile } from "@/types";
import type { Setter } from "./chatHelpers";

interface WorkspaceFolderArgs {
  activeConversationId: string | null;
  activeMode: ConversationMode;
  setConversations: Setter<Conversation[]>;
}

/**
 * The agent's workspace folder: which folder is open, its file list, recent
 * folders, opening one (dialog or typed path), reading files from it, and
 * reindexing it when it changes.
 */
export function useWorkspaceFolder({ activeConversationId, activeMode, setConversations }: WorkspaceFolderArgs) {
  // ─── Agent workspace ────────────────────────────────────────────────────────
  const [workspaceFiles, setWorkspaceFiles] = useState<WorkspaceFile[]>([]);
  const [workspaceRoot, setWorkspaceRoot] = useState<string | null>(null);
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
          await fetch("/api/workspace/files", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ root: workspaceRoot }),
          });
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
      await fetch("/api/workspace/files", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ root: recoverableRoot }),
      });
      return doRead();
    }
    return first;
  }

  // `rootHint` is the folder the caller just opened: right after
  // setWorkspaceRoot() this closure still sees the previous root, so the
  // recovery below would otherwise have nothing to re-announce.
  async function loadWorkspaceFiles(rootHint?: string) {
    const knownRoot = rootHint ?? workspaceRoot;
    let res = await fetch("/api/workspace/files");
    let data = await res.json();

    // If the server forgot the workspace root (e.g. dev-mode hot reload) but the
    // client still knows it, re-set it server-side and refetch. Keeps the agent
    // workspace from collapsing back to the landing page after agent writes.
    if (!data.root && knownRoot) {
      await fetch("/api/workspace/files", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ root: knownRoot }),
      });
      res = await fetch("/api/workspace/files");
      data = await res.json();
    }

    const files: WorkspaceFile[] = data.files ?? [];
    setWorkspaceFiles(files);
    // Only adopt the server's root if it provided one — never wipe a known client root
    if (data.root) setWorkspaceRoot(data.root);
  }

  async function openWorkspaceFolder(folderPath: string) {
    const res = await fetch("/api/workspace/files", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ root: folderPath }),
    });
    if (res.ok) {
      setWorkspaceRoot(folderPath);
      await loadWorkspaceFiles(folderPath);
      setRecentWorkspaces((prev) => {
        const next = [folderPath, ...prev.filter((p) => p !== folderPath)].slice(0, 25);
        try { localStorage.setItem("marven-recent-workspaces", JSON.stringify(next)); } catch {}
        return next;
      });
      // Persist the folder choice to the active agent conversation so it
      // re-opens automatically next time the user switches back.
      if (activeConversationId && activeMode === "agent") {
        setConversations((prev) =>
          prev.map((c) => (c.id === activeConversationId ? { ...c, workspaceRoot: folderPath } : c))
        );
      }
    }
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
    setWorkspaceFiles,
    workspaceRoot,
    setWorkspaceRoot,
    recentWorkspaces,
    readWorkspaceFile,
    loadWorkspaceFiles,
    openWorkspaceFolder,
    handleOpenFolder,
    folderInputVisible,
    setFolderInputVisible,
    folderInputValue,
    setFolderInputValue,
    handleFolderInputSubmit,
  };
}
