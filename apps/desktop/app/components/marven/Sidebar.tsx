"use client";

import { useState, useEffect, useLayoutEffect, useRef } from "react";
import type { Conversation, ConversationFolder } from "@/types";
import { MarvenLogo } from "./MarvenLogo";
import { AlertDialog } from "./AlertDialog";
import { AccountBar } from "./AccountBar";
import type { ProfileAvatar as Avatar } from "@/lib/userProfile";
import { IconButton } from "./IconButton";
import { Icon } from "./Icons";
import { filterConversations } from "@/lib/chatHelpers";
import { useMenuKeys } from "@/hooks/useMenuKeys";
import { useT } from "@/lib/i18n";
import { menuClass, menuDangerItem, menuIcon, menuItem, menuLine } from "./settings/styles";

interface SidebarProps {
  conversations: Conversation[];
  activeConversationId: string | null;
  isOpen: boolean;
  onNewChat: () => void;
  onNewAgent: () => void;
  onSelectConversation: (id: string) => void;
  onDeleteConversation: (id: string) => void;
  onPinConversation: (id: string, pinned: boolean) => void;
  onRenameConversation: (id: string, name: string) => void;
  onOpenSettings: () => void;
  userName?: string;
  userAvatar?: Avatar;
  appVersion?: string;
  folders: ConversationFolder[];
  onCreateFolder: () => void;
  onRenameFolder: (id: string, name: string) => void;
  onDeleteFolder: (id: string) => void;
  onMoveConversation: (convId: string, folderId: string | null) => void;
  onCloseSidebar: () => void;
  /** An agent is waiting for the user's answer. */
  agentWaiting?: boolean;
}

// Shared row styles: one height and one start edge for everything in the list.
const ROW_BASE = "flex min-h-[34px] w-full items-center rounded-md px-2.5 text-start text-row transition-colors duration-150";
const ROW_QUIET = "text-[var(--m-text-muted)] hover:bg-[var(--m-row)] hover:text-[var(--m-text)]";
const NAV_ROW = `${ROW_BASE} ${ROW_QUIET} gap-2.5 active:bg-[var(--m-surface-3)]`;
const SECTION_LABEL = "px-2.5 pb-1 pt-3 text-caption font-medium text-[var(--m-text-faint)]";
const EMPTY_TEXT = "px-2.5 py-1.5 text-ui text-[var(--m-text-muted)]";
const RENAME_INPUT =
  "min-w-0 flex-1 rounded-sm border border-[var(--m-accent)] bg-[var(--m-bg)] px-1.5 py-0.5 text-row text-[var(--m-text)] outline-none";
const ROW_ACTION = "opacity-0 focus-visible:opacity-100 group-hover:opacity-100";
const MENU_LABEL = "px-2.5 pb-1 pt-1.5 text-caption font-medium text-[var(--m-text-faint)]";
const MENU_WIDTH = 184;

// Open/close slide: an ease-out curve that starts quick and settles softly.
const SLIDE = "duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none";

const SIDEBAR_WIDTH_KEY = "marven-sidebar-width";
const SIDEBAR_DEFAULT_WIDTH = 260;
const SIDEBAR_MIN_WIDTH = 200;
const SIDEBAR_MAX_WIDTH = 420;

function clampSidebarWidth(width: number) {
  return Math.round(Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, width)));
}

function ConvRow({
  conv,
  isActive,
  isDragging,
  menuOpen,
  isRenaming,
  renameValue,
  onSelect,
  onOpenMenu,
  onRenameChange,
  onRenameCommit,
  onRenameCancel,
  onContextMenu,
  onDragStart,
  onDragEnd,
}: {
  conv: Conversation;
  isActive: boolean;
  isDragging?: boolean;
  menuOpen: boolean;
  isRenaming: boolean;
  renameValue: string;
  onSelect: () => void;
  onOpenMenu: (anchor: DOMRect) => void;
  onRenameChange: (value: string) => void;
  onRenameCommit: () => void;
  onRenameCancel: () => void;
  onContextMenu?: (e: React.MouseEvent) => void;
  onDragStart?: (e: React.DragEvent) => void;
  onDragEnd?: (e: React.DragEvent) => void;
}) {
  const { t } = useT();
  return (
    <div
      role="button"
      tabIndex={0}
      aria-current={isActive ? "true" : undefined}
      draggable={!isRenaming}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      className={`on-raised group relative select-none ${ROW_BASE} ${
        isActive
          ? "bg-[var(--m-row)] font-medium text-[var(--m-text)]"
          : menuOpen
          ? "bg-[var(--m-row)] text-[var(--m-text)]"
          : ROW_QUIET
      } ${isDragging ? "opacity-40" : ""}`}
      onClick={() => { if (!isRenaming) onSelect(); }}
      onContextMenu={onContextMenu}
      onKeyDown={(e) => {
        // Enter on the "⋯" button is for its menu, not for the row.
        if (isRenaming || e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect();
        }
      }}
    >
      {conv.pinned && (
        <span className="me-2 text-[var(--m-text-faint)]" title={t("sidebar.pinned")}>
          <Icon name="push-pin" className="h-3.5 w-3.5" />
        </span>
      )}
      {isRenaming ? (
        <input
          autoFocus
          value={renameValue}
          onChange={(e) => onRenameChange(e.target.value)}
          onFocus={(e) => e.currentTarget.select()}
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") onRenameCommit();
            if (e.key === "Escape") onRenameCancel();
          }}
          onBlur={onRenameCommit}
          aria-label={t("sidebar.rename")}
          className={RENAME_INPUT}
        />
      ) : (
        <span className="min-w-0 flex-1 truncate pe-6">
          {conv.name || t("sidebar.untitled")}
        </span>
      )}

      {!isRenaming && (
        <IconButton
          icon="dots-three"
          label={t("sidebar.moreOptions")}
          data-conv-menu-trigger
          onClick={(e) => { e.stopPropagation(); onOpenMenu(e.currentTarget.getBoundingClientRect()); }}
          aria-label={`${t("sidebar.moreOptions")}: ${conv.name || t("sidebar.untitled")}`}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          className={`absolute end-1 top-1/2 -translate-y-1/2 ${menuOpen ? "" : `${ROW_ACTION} group-focus-within:opacity-100`}`}
        />
      )}
    </div>
  );
}

function FolderRow({
  folder,
  isCollapsed,
  isRenaming,
  renameValue,
  isDragOver,
  onToggle,
  onOpenMenu,
  onContextMenu,
  onRenameChange,
  onRenameCommit,
  onRenameCancel,
  onDragOver,
  onDragLeave,
  onDrop,
  children,
}: {
  folder: ConversationFolder;
  isCollapsed: boolean;
  isRenaming: boolean;
  renameValue: string;
  isDragOver: boolean;
  onToggle: () => void;
  onOpenMenu: (anchor: DOMRect) => void;
  onContextMenu: (e: React.MouseEvent) => void;
  onRenameChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onRenameCommit: () => void;
  onRenameCancel: () => void;
  onDragOver: (e: React.DragEvent) => void;
  onDragLeave: (e: React.DragEvent) => void;
  onDrop: (e: React.DragEvent) => void;
  children: React.ReactNode;
}) {
  const { t } = useT();
  return (
    <div className="mb-1">
      <div
        className={`on-raised group gap-2.5 pe-1 ${ROW_BASE} ${
          isDragOver
            ? "bg-[var(--m-accent-soft)] text-[var(--m-text)] outline outline-1 outline-[var(--m-accent)]/50"
            : ROW_QUIET
        }`}
        onContextMenu={onContextMenu}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
        {isRenaming && <Icon name="folder" />}
        {isRenaming ? (
          <input
            autoFocus
            aria-label={t("sidebar.rename")}
            className={RENAME_INPUT}
            value={renameValue}
            onChange={onRenameChange}
            onBlur={onRenameCommit}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter") onRenameCommit();
              if (e.key === "Escape") onRenameCancel();
            }}
            onClick={(e) => e.stopPropagation()}
          />
        ) : (
          <button type="button" onClick={onToggle} aria-expanded={!isCollapsed} className="flex min-h-[34px] min-w-0 flex-1 items-center gap-2.5 rounded-md text-start">
            <Icon name={isCollapsed ? "folder" : "folder-open"} />
            <span className="truncate">{folder.name}</span>
            <Icon
              name="caret-right"
              className={`-ms-1 h-3 w-3 text-[var(--m-text-faint)] transition-transform ${isCollapsed ? "rtl:-scale-x-100" : "rotate-90"}`}
            />
          </button>
        )}
        {!isRenaming && (
          <IconButton
            icon="dots-three"
            label={t("sidebar.moreOptions")}
            onClick={(e) => onOpenMenu(e.currentTarget.getBoundingClientRect())}
            aria-label={t("access.folderOptions", { name: folder.name })}
            aria-haspopup="menu"
            className={ROW_ACTION}
          />
        )}
      </div>
      {!isCollapsed && <div className="ps-4">{children}</div>}
    </div>
  );
}

type Side = "chat" | "agent";

type ContextMenuState =
  | { kind: "conversation"; convId: string; x: number; y: number }
  | { kind: "folder"; folderId: string; x: number; y: number }
  | null;

export function Sidebar({
  conversations,
  activeConversationId,
  isOpen,
  onNewChat,
  onNewAgent,
  onSelectConversation,
  onDeleteConversation,
  onPinConversation,
  onRenameConversation,
  onOpenSettings,
  userName,
  userAvatar,
  appVersion,
  folders,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onMoveConversation,
  onCloseSidebar,
  agentWaiting = false,
}: SidebarProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [contextMenu, setContextMenu] = useState<ContextMenuState>(null);
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(new Set());
  const contextMenuRef = useRef<HTMLDivElement>(null);

  // Clip the content only while closed or sliding — once fully open the
  // account menu's flyouts need to extend past the sidebar's edge. `settledOpen`
  // is the state whose slide has finished, so a toggle clips in the same render
  // that starts the slide, and unclips when the width transition ends.
  const [settledOpen, setSettledOpen] = useState(isOpen);
  useEffect(() => {
    // No transition runs under reduced motion, so no transitionend will fire.
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) setSettledOpen(isOpen);
  }, [isOpen]);
  const { t } = useT();

  // Width set by dragging the sidebar's edge, remembered across launches.
  // Read after mount: the server renders the default, and hydration keeps the
  // server's inline style, so a saved width must come in as a state update.
  const [width, setWidth] = useState(SIDEBAR_DEFAULT_WIDTH);
  const [resizing, setResizing] = useState(false);
  const asideRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    try {
      const saved = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY));
      if (saved) setWidth(clampSidebarWidth(saved));
    } catch { /* best effort */ }
  }, []);

  function saveWidth(next: number) {
    setWidth(next);
    try {
      if (next === SIDEBAR_DEFAULT_WIDTH) localStorage.removeItem(SIDEBAR_WIDTH_KEY);
      else localStorage.setItem(SIDEBAR_WIDTH_KEY, String(next));
    } catch { /* best effort */ }
  }

  function startResize(e: React.PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const rtl = document.documentElement.dir === "rtl";
    const startX = e.clientX;
    const startWidth = width;
    let latest: number | null = null;
    setResizing(true);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    const onMove = (ev: PointerEvent) => {
      const delta = rtl ? startX - ev.clientX : ev.clientX - startX;
      latest = clampSidebarWidth(startWidth + delta);
      setWidth(latest);
    };
    const onUp = () => {
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onUp);
      handle.removeEventListener("pointercancel", onUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      setResizing(false);
      if (latest !== null) saveWidth(latest);
    };
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onUp);
    handle.addEventListener("pointercancel", onUp);
  }

  function nudgeWidth(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    // The handle sits on the sidebar's end edge: moving it outward widens it.
    const grow = (e.key === "ArrowRight") !== (document.documentElement.dir === "rtl");
    saveWidth(clampSidebarWidth(width + (grow ? 16 : -16)));
  }

  // Per-conversation "⋯" menu (Rename / Pin / Delete) and inline rename.
  // Positioned by `bottom` when opening upward (the default), `top` when it can't fit above.
  const [actionsMenu, setActionsMenu] = useState<{ convId: string; x: number; top?: number; bottom?: number } | null>(null);
  // Deleting asks first: a chat can't be brought back (except from a backup).
  const [pendingDelete, setPendingDelete] = useState<{ kind: "chat" | "folder"; id: string; name: string } | null>(null);
  const actionsMenuRef = useRef<HTMLDivElement>(null);
  const [renamingConvId, setRenamingConvId] = useState<string | null>(null);
  const [convRenameValue, setConvRenameValue] = useState("");

  function openActionsMenu(convId: string, anchor: DOMRect) {
    const width = MENU_WIDTH, approxHeight = 170 + Math.min(folders.length, 6) * 34;
    const rtl = document.documentElement.dir === "rtl";
    // Align to the button's end edge and open upward; drop below only when
    // there isn't room above (a row right under the top of the window).
    const x = Math.max(8, rtl ? anchor.left : anchor.right - width);
    const position =
      anchor.top - approxHeight - 4 >= 8
        ? { bottom: window.innerHeight - anchor.top + 4 }
        : { top: anchor.bottom + 4 };
    setContextMenu(null);
    setActionsMenu((prev) => (prev?.convId === convId ? null : { convId, x, ...position }));
  }

  function commitConvRename() {
    if (renamingConvId) onRenameConversation(renamingConvId, convRenameValue);
    setRenamingConvId(null);
  }

  useMenuKeys(actionsMenuRef, actionsMenu !== null, () => setActionsMenu(null));
  useMenuKeys(contextMenuRef, contextMenu !== null, () => setContextMenu(null));
  useEffect(() => {
    if (!actionsMenu) return;
    function handleOutside(e: MouseEvent) {
      const target = e.target as Element;
      // Clicks on a "⋯" trigger are handled by its own toggle.
      if (target.closest?.("[data-conv-menu-trigger]")) return;
      if (actionsMenuRef.current && !actionsMenuRef.current.contains(target)) setActionsMenu(null);
    }
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [actionsMenu]);

  // Drag state: id of the conv being dragged, and which target is hovered.
  // "__unfiled__" means the unfiled drop zone.
  // draggingConvIdRef is the source of truth for drop handlers — it's set
  // synchronously so it's never null by the time drop fires, even if React
  // hasn't flushed the state update yet.
  const draggingConvIdRef = useRef<string | null>(null);
  const [draggingConvId, setDraggingConvId] = useState<string | null>(null);
  const [dragOverTarget, setDragOverTarget] = useState<string | null>(null);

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

  // Chats and agents are two separate sides; the open conversation says which one is shown.
  const view: Side = conversations.find((c) => c.id === activeConversationId)?.mode === "agent" ? "agent" : "chat";
  const lastOpen = useRef<Partial<Record<Side, string>>>({});
  useEffect(() => {
    if (activeConversationId) lastOpen.current[view] = activeConversationId;
  }, [activeConversationId, view]);

  /** Go to the other side: what was last open there, else its latest, else a new one. */
  function switchTo(side: Side) {
    if (side === view) return;
    setSearchQuery("");
    const there = conversations.filter((c) => (c.mode === "agent") === (side === "agent"));
    const target =
      there.find((c) => c.id === lastOpen.current[side]) ??
      there.reduce<Conversation | undefined>((latest, c) => (latest && latest.updatedAt > c.updatedAt ? latest : c), undefined);
    if (target) onSelectConversation(target.id);
    else if (side === "agent") onNewAgent();
    else onNewChat();
  }

  const visibleConvs = conversations.filter((c) => (c.mode === "agent") === (view === "agent"));
  const pinnedConvs = visibleConvs.filter((c) => c.pinned);
  const unpinnedConvs = visibleConvs.filter((c) => !c.pinned);

  const isSearching = searchQuery.trim().length > 0;
  const searchResults = isSearching ? filterConversations(visibleConvs, searchQuery) : null;

  // The dragged conv — used to decide whether to show the unfiled drop zone.
  const draggingConv = draggingConvId ? conversations.find((c) => c.id === draggingConvId) : null;
  // Show the unfiled drop zone only when dragging a conv that's inside a folder.
  const showUnfiledDropZone = !!draggingConv?.folderId;

  function handleDragStart(e: React.DragEvent, convId: string) {
    e.dataTransfer.effectAllowed = "move";
    draggingConvIdRef.current = convId;
    // Delay the state update by one frame — setting state synchronously inside
    // onDragStart triggers an immediate re-render that can cause Chromium to
    // abort the drag before it fully starts.
    requestAnimationFrame(() => setDraggingConvId(convId));
  }

  function handleDragEnd() {
    draggingConvIdRef.current = null;
    setDraggingConvId(null);
    setDragOverTarget(null);
  }

  function handleFolderDragOver(e: React.DragEvent, folderId: string) {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    setDragOverTarget(folderId);
  }

  function handleFolderDragLeave(e: React.DragEvent, folderId: string) {
    // Only clear if we're actually leaving the element (not entering a child).
    const related = e.relatedTarget as Node | null;
    if (!e.currentTarget.contains(related)) {
      setDragOverTarget((prev) => (prev === folderId ? null : prev));
    }
  }

  function handleFolderDrop(e: React.DragEvent, folderId: string) {
    e.preventDefault();
    const convId = draggingConvIdRef.current;
    if (convId) onMoveConversation(convId, folderId);
    draggingConvIdRef.current = null;
    setDraggingConvId(null);
    setDragOverTarget(null);
  }

  function handleUnfiledDragOver(e: React.DragEvent) {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    setDragOverTarget("__unfiled__");
  }

  function handleUnfiledDragLeave(e: React.DragEvent) {
    const related = e.relatedTarget as Node | null;
    if (!e.currentTarget.contains(related)) {
      setDragOverTarget((prev) => (prev === "__unfiled__" ? null : prev));
    }
  }

  function handleUnfiledDrop(e: React.DragEvent) {
    e.preventDefault();
    const convId = draggingConvIdRef.current;
    if (convId) onMoveConversation(convId, null);
    draggingConvIdRef.current = null;
    setDraggingConvId(null);
    setDragOverTarget(null);
  }

  return (
    <>
    {/* Carries the sidebar's colour up through the title bar, behind the window
        buttons. Where there is no title bar, the sidebar itself covers it. */}
    <div
      aria-hidden
      style={{ width: isOpen ? width : 0 }}
      className={`pointer-events-none fixed start-0 top-0 h-9 bg-[var(--m-sidebar)] ${SLIDE} ${resizing ? "transition-none" : "transition-[width]"}`}
    />
    <aside
      ref={asideRef}
      aria-hidden={!isOpen}
      inert={!isOpen}
      style={{ width: isOpen ? width : 0 }}
      className={`relative h-full shrink-0 bg-[var(--m-sidebar)] ${SLIDE} ${
        // No width animation while dragging, so the edge follows the pointer.
        resizing ? "transition-none" : "transition-[width]"
      } ${
        isOpen && settledOpen ? "overflow-visible" : "overflow-hidden"
      }`}
      onTransitionEnd={(e) => {
        if (e.target === e.currentTarget && e.propertyName === "width") setSettledOpen(isOpen);
      }}
    >
      {isOpen && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={t("sidebar.resize")}
          aria-valuemin={SIDEBAR_MIN_WIDTH}
          aria-valuemax={SIDEBAR_MAX_WIDTH}
          aria-valuenow={width}
          title={t("sidebar.resize")}
          tabIndex={0}
          onPointerDown={startResize}
          onDoubleClick={() => saveWidth(SIDEBAR_DEFAULT_WIDTH)}
          onKeyDown={nudgeWidth}
          className="absolute inset-y-0 -end-[3px] z-20 w-1.5 cursor-col-resize outline-none after:absolute after:inset-y-0 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:bg-transparent after:transition-colors hover:after:bg-[var(--m-accent)]/70 focus-visible:after:bg-[var(--m-accent)] active:after:bg-[var(--m-accent)]"
        />
      )}
      {/* Fixed-width content: the panel's width animates over it, so nothing
          reflows mid-slide; it also fades and drifts toward the edge. */}
      <div
        style={{ width }}
        className={`flex h-full flex-col ${SLIDE} transition-[opacity,translate] ${
          // "translate-none" (not translate-x-0) when open: any translate makes this
          // a containing block, which would offset the fixed-position context menu.
          isOpen ? "translate-none opacity-100" : "-translate-x-3 opacity-0 rtl:translate-x-3"
        }`}
      >
          {/* Brand */}
          <div className="on-raised flex h-12 shrink-0 items-center gap-1 pe-2 ps-3.5">
            <MarvenLogo size={24} decorative />
            <span className="ms-1 min-w-0 flex-1 truncate text-body font-semibold ltr:tracking-tight text-[var(--m-text)]">Marven</span>
            <div role="group" aria-label={t("sidebar.switchSide")} className="flex shrink-0 gap-0.5">
              {([
                { id: "chat", label: t("sidebar.chats"), icon: "chat-circle" },
                { id: "agent", label: t("sidebar.agentsTab"), icon: "code" },
              ] as const).map(({ id, label, icon }) => {
                const waiting = id === "agent" && agentWaiting && view !== "agent";
                return (
                  <span key={id} className="relative flex">
                    <IconButton
                      icon={icon}
                      label={waiting ? t("sidebar.agentsWaiting") : label}
                      pressed={view === id}
                      onClick={() => switchTo(id)}
                    />
                    {waiting && <span className="pointer-events-none absolute end-0.5 top-0.5 h-2 w-2 rounded-full bg-[var(--m-accent)]" />}
                  </span>
                );
              })}
            </div>
            <IconButton
              icon="sidebar-simple"
              label={t("sidebar.closeSidebar")}
              onClick={onCloseSidebar}
              iconClassName="rtl:-scale-x-100"
            />
          </div>

          {/* Primary actions — icon rows, no borders */}
          <nav className="flex flex-col gap-px px-2 pb-1 pt-1">
            {/* One "new" action, for the side the icons above are on */}
            <button type="button" onClick={view === "agent" ? onNewAgent : onNewChat} className={NAV_ROW}>
              <Icon name="note-pencil" />
              <span className="truncate">{view === "agent" ? t("sidebar.newAgent") : t("sidebar.newChat")}</span>
            </button>
            <label className={`on-raised ${ROW_BASE} ${ROW_QUIET} cursor-text gap-2.5 pe-1 focus-within:bg-[var(--m-row)] focus-within:text-[var(--m-text)]`}>
              <Icon name="magnifying-glass" />
              <input
                type="text"
                placeholder={t("sidebar.search")}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="min-w-0 flex-1 bg-transparent text-row text-[var(--m-text)] placeholder-[var(--m-text-muted)] outline-none focus:placeholder-[var(--m-text-faint)]"
              />
              {searchQuery && <IconButton icon="x" label={t("sidebar.clearSearch")} onClick={() => setSearchQuery("")} />}
            </label>
            <button type="button" onClick={onCreateFolder} className={NAV_ROW}>
              <Icon name="folder-plus" />
              <span className="truncate">{t("sidebar.newFolder")}</span>
            </button>
          </nav>

          {/* Conversation list */}
          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
            {isSearching ? (
              /* ── Search results (flat) ── */
              searchResults!.length === 0 ? (
                <p className={EMPTY_TEXT}>{t("sidebar.noResults")}</p>
              ) : (
                searchResults!.map((conv) => (
                  <ConvRow
                    key={conv.id}
                    conv={conv}
                    isActive={conv.id === activeConversationId}
                    isDragging={draggingConvId === conv.id}
                    onSelect={() => onSelectConversation(conv.id)}
                    menuOpen={actionsMenu?.convId === conv.id}
                    onOpenMenu={(rect) => openActionsMenu(conv.id, rect)}
                    isRenaming={renamingConvId === conv.id}
                    renameValue={convRenameValue}
                    onRenameChange={setConvRenameValue}
                    onRenameCommit={commitConvRename}
                    onRenameCancel={() => setRenamingConvId(null)}
                    onContextMenu={(e) => { e.preventDefault(); setContextMenu({ kind: "conversation", convId: conv.id, x: e.clientX, y: e.clientY }); }}
                    onDragStart={(e) => handleDragStart(e, conv.id)}
                    onDragEnd={handleDragEnd}
                  />
                ))
              )
            ) : (
              /* ── Normal grouped view ── */
              <>
                {/* Pinned section */}
                {pinnedConvs.length > 0 && (
                  <div>
                    <p className={SECTION_LABEL}>{t("sidebar.pinned")}</p>
                    {pinnedConvs.map((conv) => (
                      <ConvRow
                        key={conv.id}
                        conv={conv}
                        isActive={conv.id === activeConversationId}
                        isDragging={draggingConvId === conv.id}
                        onSelect={() => onSelectConversation(conv.id)}
                        menuOpen={actionsMenu?.convId === conv.id}
                        onOpenMenu={(rect) => openActionsMenu(conv.id, rect)}
                        isRenaming={renamingConvId === conv.id}
                        renameValue={convRenameValue}
                        onRenameChange={setConvRenameValue}
                        onRenameCommit={commitConvRename}
                        onRenameCancel={() => setRenamingConvId(null)}
                        onContextMenu={(e) => { e.preventDefault(); setContextMenu({ kind: "conversation", convId: conv.id, x: e.clientX, y: e.clientY }); }}
                        onDragStart={(e) => handleDragStart(e, conv.id)}
                        onDragEnd={handleDragEnd}
                      />
                    ))}
                  </div>
                )}

                {/* Folders */}
                {folders.length > 0 && <div className="h-2" />}
                {folders.map((folder) => {
                  const folderConvs = unpinnedConvs.filter((c) => c.folderId === folder.id);
                  const isCollapsed = collapsedFolders.has(folder.id);
                  return (
                    <FolderRow
                      key={folder.id}
                      folder={folder}
                      isCollapsed={isCollapsed}
                      isRenaming={renamingFolderId === folder.id}
                      renameValue={renameValue}
                      isDragOver={dragOverTarget === folder.id}
                      onToggle={() =>
                        setCollapsedFolders((prev) => {
                          const next = new Set(prev);
                          if (next.has(folder.id)) next.delete(folder.id); else next.add(folder.id);
                          return next;
                        })
                      }
                      onOpenMenu={(r) => setContextMenu({ kind: "folder", folderId: folder.id, x: Math.max(8, document.documentElement.dir === "rtl" ? r.left : r.right - MENU_WIDTH), y: r.bottom + 4 })}
                      onContextMenu={(e) => { e.preventDefault(); setContextMenu({ kind: "folder", folderId: folder.id, x: e.clientX, y: e.clientY }); }}
                      onRenameChange={(e) => setRenameValue(e.target.value)}
                      onRenameCommit={() => { onRenameFolder(folder.id, renameValue); setRenamingFolderId(null); }}
                      onRenameCancel={() => setRenamingFolderId(null)}
                      onDragOver={(e) => handleFolderDragOver(e, folder.id)}
                      onDragLeave={(e) => handleFolderDragLeave(e, folder.id)}
                      onDrop={(e) => handleFolderDrop(e, folder.id)}
                    >
                      {folderConvs.map((conv) => (
                        <ConvRow
                          key={conv.id}
                          conv={conv}
                          isActive={conv.id === activeConversationId}
                          isDragging={draggingConvId === conv.id}
                          onSelect={() => onSelectConversation(conv.id)}
                          menuOpen={actionsMenu?.convId === conv.id}
                          onOpenMenu={(rect) => openActionsMenu(conv.id, rect)}
                          isRenaming={renamingConvId === conv.id}
                          renameValue={convRenameValue}
                          onRenameChange={setConvRenameValue}
                          onRenameCommit={commitConvRename}
                          onRenameCancel={() => setRenamingConvId(null)}
                          onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setContextMenu({ kind: "conversation", convId: conv.id, x: e.clientX, y: e.clientY }); }}
                          onDragStart={(e) => handleDragStart(e, conv.id)}
                          onDragEnd={handleDragEnd}
                        />
                      ))}
                      {folderConvs.length === 0 && !draggingConvId && (
                        <p className={EMPTY_TEXT}>{t("sidebar.empty")}</p>
                      )}
                    </FolderRow>
                  );
                })}

                {/* Unfiled drop zone — visible only while dragging a foldered conv */}
                {showUnfiledDropZone && (
                  <div
                    onDragOver={handleUnfiledDragOver}
                    onDragLeave={handleUnfiledDragLeave}
                    onDrop={handleUnfiledDrop}
                    className={`my-2 rounded-md border border-dashed px-3 py-2 text-center text-ui transition-colors ${
                      dragOverTarget === "__unfiled__"
                        ? "border-[var(--m-accent)] bg-[var(--m-accent-soft)] text-[var(--m-accent)]"
                        : "border-[var(--m-border)] text-[var(--m-text-muted)]"
                    }`}
                  >
                    {t("sidebar.dropToUnfile")}
                  </div>
                )}

                {/* Unfiled chats — a single list, newest first (no date groups) */}
                {(() => {
                  const unfiledConvs = unpinnedConvs.filter((c) => !c.folderId).reverse();
                  return (
                    <>
                      {unfiledConvs.length === 0 && pinnedConvs.length === 0 && folders.length === 0 && (
                        <p className={EMPTY_TEXT}>
                          {view === "agent" ? t("sidebar.noAgentSessionsYet") : t("sidebar.noChatsYet")}
                        </p>
                      )}
                      {unfiledConvs.length > 0 && (
                        <div>
                          <p className={SECTION_LABEL}>{t("sidebar.recents")}</p>
                          {unfiledConvs.map((conv) => (
                            <ConvRow
                              key={conv.id}
                              conv={conv}
                              isActive={conv.id === activeConversationId}
                              isDragging={draggingConvId === conv.id}
                              onSelect={() => onSelectConversation(conv.id)}
                              menuOpen={actionsMenu?.convId === conv.id}
                              onOpenMenu={(rect) => openActionsMenu(conv.id, rect)}
                              isRenaming={renamingConvId === conv.id}
                              renameValue={convRenameValue}
                              onRenameChange={setConvRenameValue}
                              onRenameCommit={commitConvRename}
                              onRenameCancel={() => setRenamingConvId(null)}
                              onContextMenu={(e) => { e.preventDefault(); setContextMenu({ kind: "conversation", convId: conv.id, x: e.clientX, y: e.clientY }); }}
                              onDragStart={(e) => handleDragStart(e, conv.id)}
                              onDragEnd={handleDragEnd}
                            />
                          ))}
                        </div>
                      )}
                    </>
                  );
                })()}
              </>
            )}
          </div>

          {/* "⋯" conversation menu */}
          {actionsMenu && (() => {
            const conv = conversations.find((c) => c.id === actionsMenu.convId);
            if (!conv) return null;
            return (
              <div
                ref={actionsMenuRef}
                role="menu"
                aria-label={t("sidebar.moreOptions")}
                className={`fixed z-50 ${menuClass}`}
                style={{ width: MENU_WIDTH, left: actionsMenu.x, top: actionsMenu.top, bottom: actionsMenu.bottom }}
              >
                <button
                  type="button"
                  role="menuitem"
                  className={menuItem}
                  onClick={() => {
                    setActionsMenu(null);
                    setRenamingConvId(conv.id);
                    setConvRenameValue(conv.name || "");
                  }}
                >
                  <Icon name="pencil-simple" className={menuIcon} />
                  {t("sidebar.rename")}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className={menuItem}
                  onClick={() => { setActionsMenu(null); onPinConversation(conv.id, !conv.pinned); }}
                >
                  <Icon name="push-pin" className={menuIcon} />
                  {conv.pinned ? t("sidebar.unpin") : t("sidebar.pin")}
                </button>
                {(folders.some((f) => f.id !== conv.folderId) || conv.folderId) && (
                  <div role="group" aria-label={t("sidebar.moveTo")} className="mt-1 max-h-[204px] overflow-y-auto border-t border-[var(--m-border-subtle)] pt-1">
                    <p aria-hidden className={MENU_LABEL}>{t("sidebar.moveTo")}</p>
                    {folders.filter((f) => f.id !== conv.folderId).map((folder) => (
                      <button key={folder.id} type="button" role="menuitem" className={menuItem} onClick={() => { onMoveConversation(conv.id, folder.id); setActionsMenu(null); }}>
                        <span className="truncate">{folder.name}</span>
                      </button>
                    ))}
                    {conv.folderId && (
                      <button type="button" role="menuitem" className={menuItem} onClick={() => { onMoveConversation(conv.id, null); setActionsMenu(null); }}>
                        {t("sidebar.removeFromFolder")}
                      </button>
                    )}
                  </div>
                )}
                <div className={menuLine} />
                <button
                  type="button"
                  role="menuitem"
                  className={menuDangerItem}
                  onClick={() => { setActionsMenu(null); setPendingDelete({ kind: "chat", id: conv.id, name: conv.name }); }}
                >
                  <Icon name="trash" />
                  {t("sidebar.delete")}
                </button>
              </div>
            );
          })()}

          {/* Context menu */}
          {contextMenu && (
            <div
              ref={contextMenuRef}
              className={`fixed z-50 ${menuClass}`}
              style={{ width: MENU_WIDTH, left: Math.min(contextMenu.x, window.innerWidth - MENU_WIDTH - 8), top: contextMenu.y }}
            >
              {contextMenu.kind === "conversation" && (
                <>
                  <p className={MENU_LABEL}>{t("sidebar.moveTo")}</p>
                  {folders.map((folder) => (
                    <button
                      key={folder.id}
                      type="button"
                      className={menuItem}
                      onClick={() => { onMoveConversation(contextMenu.convId, folder.id); setContextMenu(null); }}
                    >
                      <span className="truncate">{folder.name}</span>
                    </button>
                  ))}
                  {(() => {
                    const conv = conversations.find((c) => c.id === contextMenu.convId);
                    return conv?.folderId ? (
                      <button
                        type="button"
                        className={menuItem}
                        onClick={() => { onMoveConversation(contextMenu.convId, null); setContextMenu(null); }}
                      >
                        {t("sidebar.removeFromFolder")}
                      </button>
                    ) : null;
                  })()}
                  {folders.length === 0 && (
                    <p className={EMPTY_TEXT}>{t("sidebar.noFoldersYet")}</p>
                  )}
                </>
              )}
              {contextMenu.kind === "folder" && (
                <>
                  <button
                    type="button"
                    className={menuItem}
                    onClick={() => {
                      const folder = folders.find((f) => f.id === contextMenu.folderId);
                      if (folder) { setRenamingFolderId(folder.id); setRenameValue(folder.name); }
                      setContextMenu(null);
                    }}
                  >
                    <Icon name="pencil-simple" className={menuIcon} />
                    {t("sidebar.rename")}
                  </button>
                  <button
                    type="button"
                    className={menuDangerItem}
                    onClick={() => {
                      const folder = folders.find((f) => f.id === contextMenu.folderId);
                      setPendingDelete({ kind: "folder", id: contextMenu.folderId, name: folder?.name ?? "" });
                      setContextMenu(null);
                    }}
                  >
                    <Icon name="trash" />
                    {t("sidebar.deleteFolder")}
                  </button>
                </>
              )}
            </div>
          )}

          {pendingDelete && (
            <AlertDialog
              title={pendingDelete.kind === "chat"
                ? t("sidebar.confirmDeleteChat", { name: pendingDelete.name })
                : t("sidebar.confirmDeleteFolder", { name: pendingDelete.name })}
              focusCancel // so Enter doesn't delete by accident
              onCancel={() => setPendingDelete(null)}
              confirm={{
                label: pendingDelete.kind === "chat" ? t("sidebar.delete") : t("sidebar.deleteFolder"),
                danger: true,
                run: () => {
                  if (pendingDelete.kind === "chat") onDeleteConversation(pendingDelete.id);
                  else onDeleteFolder(pendingDelete.id);
                  setPendingDelete(null);
                },
              }}
            >
              {pendingDelete.kind === "chat" ? t("sidebar.confirmDeleteChatHint") : t("sidebar.confirmDeleteFolderHint")}
            </AlertDialog>
          )}

          {/* Account + settings + glitch report at bottom */}
          <AccountBar
            userName={userName}
            userAvatar={userAvatar}
            appVersion={appVersion}
            onOpenSettings={onOpenSettings}
          />
      </div>
    </aside>
    </>
  );
}
