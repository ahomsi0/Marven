"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import type { WorkspaceFile } from "@/types";
import i18n, { useT } from "@/lib/i18n";
import { showNotice, showUndo } from "@/lib/notices";
import { IconButton } from "./IconButton";
import { Icon, type IconName } from "./Icons";
import { menuClass, menuDangerItem, menuIcon, menuItem, menuLine } from "./settings/styles";

interface ContextMenuState {
  node: TreeNode;
  x: number;
  y: number;
}

interface FileExplorerProps {
  files: WorkspaceFile[];
  workspaceRoot: string | null;
  selectedFilePath: string | null;
  onSelectFile: (path: string) => void;
  onRefreshFiles: () => void;
  onOpenFolder: () => void;
}

// ── File tree ─────────────────────────────────────────────────────────────────

interface TreeNode {
  name: string;
  path: string;
  type: "file" | "folder";
  children: TreeNode[];
}

function buildTree(files: WorkspaceFile[]): TreeNode[] {
  const dirs = new Map<string, TreeNode>();
  const root: TreeNode[] = [];
  const sorted = [...files].sort((a, b) => a.path.localeCompare(b.path));

  function ensureDir(dirPath: string): TreeNode[] {
    if (!dirPath) return root;
    if (dirs.has(dirPath)) return dirs.get(dirPath)!.children;
    const parts = dirPath.split("/");
    let parent = root;
    let cur = "";
    for (const part of parts) {
      cur = cur ? `${cur}/${part}` : part;
      if (!dirs.has(cur)) {
        const node: TreeNode = { name: part, path: cur, type: "folder", children: [] };
        dirs.set(cur, node);
        parent.push(node);
      }
      parent = dirs.get(cur)!.children;
    }
    return parent;
  }

  for (const entry of sorted) {
    if (entry.type === "folder") {
      ensureDir(entry.path);
      continue;
    }
    const parts = entry.path.split("/");
    const parent = ensureDir(parts.slice(0, -1).join("/"));
    parent.push({ name: parts[parts.length - 1], path: entry.path, type: "file", children: [] });
  }

  function sort(nodes: TreeNode[]): TreeNode[] {
    return nodes
      .sort((a, b) => {
        if (a.type !== b.type) return a.type === "folder" ? -1 : 1;
        return a.name.localeCompare(b.name);
      })
      .map((n) => ({ ...n, children: sort(n.children) }));
  }
  return sort(root);
}

function allFolderPaths(nodes: TreeNode[]): string[] {
  const paths: string[] = [];
  function walk(ns: TreeNode[]) {
    for (const n of ns) {
      if (n.type === "folder") { paths.push(n.path); walk(n.children); }
    }
  }
  walk(nodes);
  return paths;
}

const CODE_EXTS = ["ts", "tsx", "js", "jsx", "mjs", "cjs", "py", "html", "htm", "css", "scss", "sass", "rs", "go", "java", "c", "h", "cc", "cpp", "hpp", "php", "rb", "swift", "kt", "sql", "vue", "svelte", "sh", "bash", "zsh"];
const DATA_EXTS = ["json", "yml", "yaml", "toml", "xml"];
const IMAGE_EXTS = ["png", "jpg", "jpeg", "gif", "svg", "webp", "ico", "bmp"];
const TEXT_EXTS = ["md", "mdx", "markdown", "txt"];

/** A file's icon in the tree and the editor tabs. The colour is only a hint, so the name stays the loudest. */
export function FileTypeIcon({ name }: { name: string }) {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  const [icon, tint]: [IconName, string] = CODE_EXTS.includes(ext) ? ["file-code", "--m-cloud"]
    : DATA_EXTS.includes(ext) ? ["file-code", "--m-warn"]
    : IMAGE_EXTS.includes(ext) ? ["image", "--m-violet"]
    : ext === "pdf" ? ["file-pdf", "--m-danger"]
    : TEXT_EXTS.includes(ext) ? ["file-text", "--m-text-muted"]
    : ["file", "--m-text-muted"];
  return <Icon name={icon} className="h-3.5 w-3.5" style={{ color: `color-mix(in srgb, var(${tint}) 60%, var(--m-text-faint))` }} />;
}

const ROW = "flex h-7 w-full items-center gap-1.5 rounded-md pe-2 text-start text-ui transition-colors";

function TreeItem({
  node, depth, openFolders, selectedFilePath, onSelectFile, onToggleFolder, onContextMenu,
}: {
  node: TreeNode; depth: number; openFolders: Set<string>;
  selectedFilePath: string | null;
  onSelectFile: (path: string) => void;
  onToggleFolder: (path: string) => void;
  onContextMenu: (node: TreeNode, x: number, y: number) => void;
}) {
  const isOpen = openFolders.has(node.path);
  const isActive = node.path === selectedFilePath;
  const pl = 4 + depth * 12;

  function handleContextMenu(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    onContextMenu(node, e.clientX, e.clientY);
  }

  if (node.type === "folder") {
    return (
      <>
        <button
          type="button"
          onClick={() => onToggleFolder(node.path)}
          aria-expanded={isOpen}
          onContextMenu={handleContextMenu}
          className={`${ROW} text-[var(--m-text)] hover:bg-[var(--m-surface-2)]`}
          style={{ paddingInlineStart: pl }}
        >
          <Icon name="caret-right" className={`h-3 w-3 text-[var(--m-text-faint)] transition-transform duration-100 ${isOpen ? "rotate-90" : "rtl:-scale-x-100"}`} />
          <Icon name={isOpen ? "folder-open" : "folder"} className="h-3.5 w-3.5 text-[var(--m-text-muted)]" />
          <span className="truncate">{node.name}</span>
        </button>
        {isOpen && node.children.map((child) => (
          <TreeItem
            key={child.path} node={child} depth={depth + 1}
            openFolders={openFolders} selectedFilePath={selectedFilePath}
            onSelectFile={onSelectFile} onToggleFolder={onToggleFolder}
            onContextMenu={onContextMenu}
          />
        ))}
      </>
    );
  }

  return (
    <button
      type="button"
      onClick={() => onSelectFile(node.path)}
      onContextMenu={handleContextMenu}
      title={node.path}
      aria-current={isActive ? "true" : undefined}
      className={`${ROW} text-[var(--m-text)] ${isActive ? "bg-[var(--m-surface-3)] font-medium" : "hover:bg-[var(--m-surface-2)]"}`}
      style={{ paddingInlineStart: pl }}
    >
      {/* As wide as a folder's arrow, so names line up. */}
      <span className="w-3 shrink-0" />
      <FileTypeIcon name={node.name} />
      <span className="truncate">{node.name}</span>
    </button>
  );
}

// ─────────────────────────────────────────────────────────────────────────────

export function FileExplorer({
  files,
  workspaceRoot,
  selectedFilePath,
  onSelectFile,
  onRefreshFiles,
  onOpenFolder,
}: FileExplorerProps) {
  const { t } = useT();
  const folderName = workspaceRoot?.split("/").filter(Boolean).pop() ?? null;
  // .git internals are never useful to browse (.github / .gitignore stay).
  const visibleFiles = useMemo(
    () => files.filter((f) => f.path !== ".git" && !f.path.startsWith(".git/")),
    [files],
  );
  const tree = useMemo(() => buildTree(visibleFiles), [visibleFiles]);
  // Folders start collapsed; ones created later still auto-open (below).
  const [openFolders, setOpenFolders] = useState<Set<string>>(() => new Set());
  const [creating, setCreating] = useState<"file" | "folder" | null>(null);
  const [newName, setNewName] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const [treeCollapsed, setTreeCollapsed] = useState(false);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const contextMenuRef = useRef<HTMLDivElement>(null);

  const projectName = workspaceRoot?.split("/").filter(Boolean).pop() ?? t("panels.shared.workspace");

  // Close context menu on outside click
  useEffect(() => {
    if (!contextMenu) return;
    function handleOutside(e: MouseEvent) {
      if (contextMenuRef.current && !contextMenuRef.current.contains(e.target as Node)) {
        setContextMenu(null);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [contextMenu]);

  // Undo may be pressed after the list has rendered again for another folder.
  const refreshRef = useRef(onRefreshFiles);
  refreshRef.current = onRefreshFiles;

  async function handleDelete(node: TreeNode) {
    setContextMenu(null);
    const { name } = node;
    if (!window.confirm(i18n.t(node.type === "folder" ? "undo.confirmFolder" : "undo.confirmFile", { name }))) return;
    try {
      const res = await fetch("/api/workspace/file-ops", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: node.path, root: workspaceRoot }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        alert(d.error ?? i18n.t("panels.explorer.deleteFailed"));
        return;
      }
      const { undo } = await res.json();
      onRefreshFiles();
      showUndo(i18n.t("undo.deleted", { name }), async () => {
        const back = await fetch("/api/workspace/file-ops", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ undo }),
        });
        if (back.status === 409) showNotice({ tone: "error", text: i18n.t("undo.nameTaken", { name }) });
        else if (!back.ok) throw new Error("restore failed");
        refreshRef.current();
      });
    } catch {
      alert(i18n.t("panels.explorer.deleteFailed"));
    }
  }

  async function handleCopy(node: TreeNode) {
    setContextMenu(null);
    try {
      const res = await fetch("/api/workspace/file-ops", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: node.path, root: workspaceRoot }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        alert(d.error ?? i18n.t("panels.explorer.copyFailed"));
        return;
      }
      const data = await res.json();
      onRefreshFiles();
      if (node.type === "file" && data.path) onSelectFile(data.path);
    } catch {
      alert(i18n.t("panels.explorer.copyFailed"));
    }
  }

  function handleCopyPath(node: TreeNode) {
    setContextMenu(null);
    navigator.clipboard.writeText(node.path).catch(() => {});
  }

  async function handleCreateSubmit() {
    const name = newName.trim();
    if (!name || !workspaceRoot) { setCreating(null); setNewName(""); return; }
    setCreateError(null);
    try {
      const res = await fetch("/api/workspace/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ root: workspaceRoot, path: name, type: creating }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setCreateError(data.error ?? i18n.t("panels.explorer.createFailed"));
        return;
      }
      setCreating(null);
      setNewName("");
      onRefreshFiles();
      if (creating === "file") onSelectFile(name);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : i18n.t("panels.explorer.createFailed"));
    }
  }

  function startCreate(type: "file" | "folder") {
    setCreating(type);
    setNewName("");
    setCreateError(null);
  }

  function collapseAll() {
    setOpenFolders(new Set());
  }

  // When files change (e.g. new folder created), auto-open only the folders
  // that are genuinely NEW — re-adding every path would override folders the
  // user just collapsed, visibly popping the tree open on every agent write.
  const knownFolderPathsRef = useRef<Set<string> | null>(null);
  useEffect(() => {
    const newPaths = allFolderPaths(tree);
    setOpenFolders((prev) => {
      const known = knownFolderPathsRef.current;
      if (!known) {
        // First tree after mount: start collapsed, remember what exists.
        knownFolderPathsRef.current = new Set(newPaths);
        return prev;
      }
      const added = newPaths.filter((p) => !known.has(p));
      for (const p of newPaths) known.add(p);
      if (added.length === 0) return prev;
      const next = new Set(prev);
      added.forEach((p) => next.add(p));
      return next;
    });
  }, [tree]);

  function toggleFolder(path: string) {
    setOpenFolders((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path); else next.add(path);
      return next;
    });
  }

  return (
    <div className="flex h-full flex-col bg-[var(--m-bg)]">
      {/* Open folder button — only without a folder; once one is open, the
          workspace header shows it (and changes it). */}
      {!workspaceRoot && (
      <div className="border-b border-[var(--m-border-subtle)] px-3 py-3">
        <button
          type="button"
          onClick={onOpenFolder}
          className="flex w-full items-center gap-2 rounded-md bg-[var(--m-surface-2)] px-3 py-2 text-start text-ui text-[var(--m-text)] transition-colors hover:bg-[var(--m-surface-3)]"
        >
          <Icon name="folder-open" className="text-[var(--m-text-muted)]" />
          {folderName ? (
            <span className="truncate">{folderName}</span>
          ) : (
            <span className="truncate">{t("panels.explorer.openFolder")}</span>
          )}
          {workspaceRoot && (
            <span className="ms-auto shrink-0 text-caption text-[var(--m-text-faint)]">{t("panels.explorer.change")}</span>
          )}
        </button>
      </div>
      )}

      {/* Project root row */}
      <div className="group relative flex h-9 shrink-0 items-center gap-0.5 border-b border-[var(--m-border-subtle)] px-1">
        <IconButton
          icon={treeCollapsed ? "caret-right" : "caret-down"}
          iconClassName={`h-3 w-3 ${treeCollapsed ? "rtl:-scale-x-100" : ""}`}
          label={treeCollapsed ? t("panels.explorer.expandTree") : t("panels.explorer.collapseTree")}
          onClick={() => setTreeCollapsed((v) => !v)}
        />
        <span className="min-w-0 flex-1 truncate text-ui font-medium text-[var(--m-text)]" title={projectName}>{projectName}</span>
        {/* Over the name, so a narrow column keeps the name while these are out of sight. */}
        <div className="absolute inset-y-0 end-1 flex items-center bg-[var(--m-bg)] ps-1 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
          <IconButton icon="file-plus" label={t("panels.explorer.newFile")} onClick={() => startCreate("file")} disabled={!workspaceRoot} />
          <IconButton icon="folder-plus" label={t("sidebar.newFolder")} onClick={() => startCreate("folder")} disabled={!workspaceRoot} />
          <IconButton icon="arrow-clockwise" turns label={t("panels.shared.refresh")} onClick={onRefreshFiles} />
          <IconButton icon="arrows-in" label={t("panels.explorer.collapseAll")} onClick={collapseAll} disabled={openFolders.size === 0} />
        </div>
      </div>

      {/* Inline create input */}
      {creating && (
        <div className="border-b border-[var(--m-border-subtle)] p-1.5">
          <div className="flex h-7 items-center gap-1.5 rounded-md border border-[var(--m-border)] bg-[var(--m-bg)] px-2 transition-colors focus-within:border-[var(--m-accent)]">
            <Icon name={creating === "file" ? "file" : "folder"} className="h-3.5 w-3.5 text-[var(--m-text-muted)]" />
            <input
              autoFocus
              type="text"
              value={newName}
              onChange={(e) => { setNewName(e.target.value); setCreateError(null); }}
              onKeyDown={(e) => {
                if (e.key === "Enter") { e.preventDefault(); handleCreateSubmit(); }
                if (e.key === "Escape") { setCreating(null); setNewName(""); setCreateError(null); }
              }}
              onBlur={() => { if (!newName.trim()) { setCreating(null); setCreateError(null); } }}
              placeholder={creating === "file" ? "file.ts" : t("panels.explorer.folderPlaceholder")}
              className="w-full min-w-0 bg-transparent text-ui text-[var(--m-text)] outline-none placeholder:text-[var(--m-text-faint)]"
            />
          </div>
          {createError && (
            <p className="mt-1 px-1 text-caption text-[var(--m-danger)]">{createError}</p>
          )}
        </div>
      )}

      {/* Tree */}
      {!treeCollapsed && (
        <div className="min-h-0 flex-1 overflow-y-auto p-1">
          {tree.length === 0 && (
            <p className="px-2 py-2 text-ui text-[var(--m-text-muted)]">{t("panels.explorer.empty")}</p>
          )}
          {tree.map((node) => (
            <TreeItem
              key={node.path}
              node={node}
              depth={0}
              openFolders={openFolders}
              selectedFilePath={selectedFilePath}
              onSelectFile={onSelectFile}
              onToggleFolder={toggleFolder}
              onContextMenu={(n, x, y) => setContextMenu({ node: n, x, y })}
            />
          ))}
        </div>
      )}

      {/* Context menu */}
      {contextMenu && (
        <div
          ref={contextMenuRef}
          className={`fixed z-50 w-48 ${menuClass}`}
          // Kept inside the window: about 12rem wide and 10rem tall.
          style={{ top: Math.max(0, Math.min(contextMenu.y, window.innerHeight - 164)), left: Math.max(0, Math.min(contextMenu.x, window.innerWidth - 200)) }}
        >
          <p className="truncate px-2.5 py-1 text-caption text-[var(--m-text-faint)]">{contextMenu.node.name}</p>
          <button
            type="button"
            onClick={() => handleCopy(contextMenu.node)}
            className={menuItem}
          >
            <Icon name="copy" className={menuIcon} />
            {t("panels.explorer.duplicate")}
          </button>
          <button
            type="button"
            onClick={() => handleCopyPath(contextMenu.node)}
            className={menuItem}
          >
            <Icon name="link" className={menuIcon} />
            {t("panels.explorer.copyPath")}
          </button>
          <div className={menuLine} />
          <button
            type="button"
            onClick={() => handleDelete(contextMenu.node)}
            className={menuDangerItem}
          >
            <Icon name="trash" />
            {t("sidebar.delete")}
          </button>
        </div>
      )}
    </div>
  );
}
