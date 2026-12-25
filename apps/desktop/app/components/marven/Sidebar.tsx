"use client";

import { useState, useEffect, useLayoutEffect, useRef } from "react";
import type { Conversation, ConversationFolder } from "@/types";
import { MarvenLogo } from "./MarvenLogo";
import { AccountBar } from "./AccountBar";
import type { ProfileAvatar as Avatar } from "@/lib/userProfile";
import { ChatBubbleIcon, CodeIcon, DotsIcon, PencilIcon, PinIcon, SidebarIcon, TrashIcon } from "./Icons";
import { filterConversations } from "@/lib/chatHelpers";
import { useMenuKeys } from "@/hooks/useMenuKeys";
import { useT } from "@/lib/i18n";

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
}

// Shared row styles — icon rows up top, plain-case section labels below.
const NAV_ROW =
  "flex w-full items-center gap-3 rounded-lg px-3 py-[7px] text-start text-[14px] text-[var(--m-text)] transition-colors hover:bg-[var(--m-surface-2)]";
const NAV_ICON = "h-[18px] w-[18px] shrink-0 text-[var(--m-text-muted)]";
const SECTION_LABEL = "mb-1 mt-2 px-3 text-[13px] font-medium text-[var(--m-text-muted)]";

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
      className={`group relative flex w-full select-none items-center rounded-lg px-3 py-[7px] text-start text-[var(--m-text)] transition-colors ${
        isDragging
          ? "opacity-40"
          : isActive || menuOpen
          ? "bg-[var(--m-surface-3)]"
          : "hover:bg-[var(--m-surface-2)]"
      }`}
      onClick={() => { if (!isRenaming) onSelect(); }}
      onContextMenu={onContextMenu}
      onKeyDown={(e) => {
        if (isRenaming) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect();
        }
      }}
    >
      {conv.pinned && (
        <span className="me-1.5 text-[var(--m-accent)]" title={t("sidebar.pinned")}>
          <PinIcon className="h-3 w-3" />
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
          className="min-w-0 flex-1 rounded border border-[var(--m-accent)]/50 bg-[var(--m-bg)] px-1.5 py-0.5 text-[14px] text-[var(--m-text)] outline-none"
        />
      ) : (
        <span className="flex-1 truncate pe-7 text-[14px]">
          {conv.name || t("sidebar.untitled")}
        </span>
      )}

      {!isRenaming && (
        <button
          type="button"
          data-conv-menu-trigger
          onClick={(e) => { e.stopPropagation(); onOpenMenu(e.currentTarget.getBoundingClientRect()); }}
          aria-label={`${t("sidebar.moreOptions")}: ${conv.name || t("sidebar.untitled")}`}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          title={t("sidebar.moreOptions")}
          className={`absolute end-1.5 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-[var(--m-text-muted)] transition-opacity hover:bg-[var(--m-surface-3)] hover:text-[var(--m-text)] focus-visible:opacity-100 ${
            menuOpen ? "opacity-100" : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
          }`}
        >
          <DotsIcon className="h-3.5 w-3.5" />
        </button>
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
    <div className="mb-2">
      <div
        className={`group flex w-full items-center gap-1.5 rounded-lg py-[7px] pe-1.5 ps-3 text-[var(--m-text)] transition-colors ${
          isDragOver
            ? "outline outline-1 outline-[var(--m-accent)]/50 bg-[var(--m-accent-soft)]"
            : "hover:bg-[var(--m-surface-2)]"
        }`}
        onContextMenu={onContextMenu}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
        {isRenaming ? (
          <input
            autoFocus
            className="flex-1 bg-transparent text-[14px] font-medium text-[var(--m-text)] outline-none"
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
          <button type="button" onClick={onToggle} aria-expanded={!isCollapsed} className="flex min-w-0 flex-1 items-center gap-1.5 text-start">
            <span className="truncate text-[14px] font-medium">{folder.name}</span>
            <svg
              className={`h-2.5 w-2.5 shrink-0 text-[var(--m-text-muted)] transition-transform ${isCollapsed ? "rtl:-scale-x-100" : "rotate-90"}`}
              fill="currentColor"
              viewBox="0 0 24 24"
              aria-hidden
            >
              <path d="M8 5v14l11-7z" />
            </svg>
          </button>
        )}
        {!isRenaming && (
          <button
            type="button"
            onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); onOpenMenu(r); }}
            aria-label={t("access.folderOptions", { name: folder.name })}
            aria-haspopup="menu"
            title={t("sidebar.moreOptions")}
            className="flex h-5 w-6 shrink-0 items-center justify-center rounded-md text-[var(--m-text-muted)] opacity-0 hover:bg-[var(--m-surface-3)] hover:text-[var(--m-text)] focus-visible:opacity-100 group-hover:opacity-100"
          >
            <DotsIcon className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      {!isCollapsed && <div>{children}</div>}
    </div>
  );
}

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
}: SidebarProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [contextMenu, setContextMenu] = useState<ContextMenuState>(null);
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(new Set());
  // Which list the sidebar shows: plain chats or agent sessions.
  const [view, setView] = useState<"chat" | "agent">("chat");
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
    const width = 184, approxHeight = 170 + Math.min(folders.length, 6) * 34;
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

  // Follow the open conversation, so starting a new agent (or opening a chat)
  // switches the list to where that conversation lives.
  const activeMode = conversations.find((c) => c.id === activeConversationId)?.mode;
  useEffect(() => {
    if (activeMode) setView(activeMode === "agent" ? "agent" : "chat");
  }, [activeConversationId, activeMode]);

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
    <aside
      ref={asideRef}
      aria-hidden={!isOpen}
      inert={!isOpen}
      style={{ width: isOpen ? width : 0 }}
      className={`relative h-full shrink-0 border-e bg-[var(--m-surface)] ${SLIDE} ${
        // No width animation while dragging, so the edge follows the pointer.
        resizing ? "transition-none" : "transition-[width,border-color]"
      } ${isOpen ? "border-[var(--m-border-subtle)]" : "border-transparent"} ${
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
          <div className="flex h-12 shrink-0 items-center gap-2 border-b border-[var(--m-border-subtle)] px-3.5">
            <button
              type="button"
              onClick={onCloseSidebar}
              className="me-1 shrink-0 rounded-md p-1.5 text-[var(--m-text-muted)] transition-colors hover:bg-[var(--m-surface-2)] hover:text-[var(--m-text)]"
              aria-label={t("sidebar.closeSidebar")}
              title={t("sidebar.closeSidebar")}
            >
              <SidebarIcon className="h-[18px] w-[18px] rtl:-scale-x-100" />
            </button>
            <MarvenLogo size={22} />
            <span className="text-[15px] font-semibold text-[var(--m-text)]">Marven</span>
          </div>

          {/* Chats / agent sessions switcher — underline tabs, full width */}
          <div
            role="tablist"
            aria-label={t("sidebar.showConversations")}
            className="flex shrink-0 border-b border-[var(--m-border-subtle)] px-2"
          >
            {([
              { id: "chat", label: t("sidebar.chats"), full: t("sidebar.chats"), Icon: ChatBubbleIcon },
              { id: "agent", label: t("sidebar.agentsTab"), full: t("sidebar.agentSessions"), Icon: CodeIcon },
            ] as const).map(({ id, label, full, Icon }) => (
              <button
                key={id}
                type="button"
                role="tab"
                onClick={() => setView(id)}
                aria-selected={view === id}
                title={full}
                className={`-mb-px flex h-9 flex-1 items-center justify-center gap-1.5 border-b-2 text-[12px] font-medium transition-colors ${
                  view === id
                    ? "border-[var(--m-accent)] text-[var(--m-text)]"
                    : "border-transparent text-[var(--m-text-muted)] hover:text-[var(--m-text)]"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            ))}
          </div>

          {/* Primary actions — icon rows, no borders */}
          <nav className="flex flex-col px-2 pb-2 pt-2">
            {/* One "new" action, matching the list the switcher above is showing */}
            {view === "agent" ? (
              <button type="button" onClick={onNewAgent} className={NAV_ROW}>
                <svg className={`${NAV_ICON} text-[var(--m-accent)]`} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                  <path d="M12 2.5 20.5 7.25v9.5L12 21.5 3.5 16.75v-9.5z" />
                  <path d="M12 8v8M8 12h8" />
                </svg>
                {t("sidebar.newAgent")}
              </button>
            ) : (
              <button type="button" onClick={onNewChat} className={NAV_ROW}>
                <svg className={NAV_ICON} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                  <path d="M21 12a8.5 8.5 0 0 1-12.3 7.6L3 21l1.4-5.2A8.5 8.5 0 1 1 21 12z" />
                  <path d="M12 8.5v7M8.5 12h7" />
                </svg>
                {t("sidebar.newChat")}
              </button>
            )}
            <label className={`${NAV_ROW} cursor-text focus-within:bg-[var(--m-surface-2)]`}>
              <svg className={NAV_ICON} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                <circle cx="11" cy="11" r="7" />
                <path d="m20 20-3.5-3.5" />
              </svg>
              <input
                type="text"
                placeholder={t("sidebar.search")}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="min-w-0 flex-1 bg-transparent text-[14px] text-[var(--m-text)] placeholder-[var(--m-text)] outline-none focus:placeholder-[var(--m-text-faint)]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  aria-label={t("sidebar.clearSearch")}
                  className="text-[var(--m-text-faint)] hover:text-[var(--m-text-muted)]"
                >
                  ×
                </button>
              )}
            </label>
          </nav>

          {/* Conversation list */}
          <div className="min-h-0 flex-1 overflow-y-auto px-2 pt-1">
            {isSearching ? (
              /* ── Search results (flat) ── */
              searchResults!.length === 0 ? (
                <p className="px-3 py-2 text-[13px] text-[var(--m-text-faint)]">{t("sidebar.noResults")}</p>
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
                  <div className="mb-3">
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
                      onOpenMenu={(r) => setContextMenu({ kind: "folder", folderId: folder.id, x: Math.max(8, document.documentElement.dir === "rtl" ? r.left : r.right - 160), y: r.bottom + 4 })}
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
                        <p className="px-3 py-1 text-[13px] text-[var(--m-text-faint)]">{t("sidebar.empty")}</p>
                      )}
                    </FolderRow>
                  );
                })}

                {/* "+ New folder" small button */}
                <button
                  type="button"
                  onClick={onCreateFolder}
                  className="mb-3 flex w-full items-center gap-1.5 rounded-lg px-3 py-[7px] text-[13px] text-[var(--m-text-muted)] hover:bg-[var(--m-surface-2)] hover:text-[var(--m-text)]"
                >
                  <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
                  </svg>
                  {t("sidebar.newFolder")}
                </button>

                {/* Unfiled drop zone — visible only while dragging a foldered conv */}
                {showUnfiledDropZone && (
                  <div
                    onDragOver={handleUnfiledDragOver}
                    onDragLeave={handleUnfiledDragLeave}
                    onDrop={handleUnfiledDrop}
                    className={`mb-2 rounded-md border border-dashed px-3 py-2 text-center text-[12px] transition-colors ${
                      dragOverTarget === "__unfiled__"
                        ? "border-[var(--m-accent)]/60 bg-[var(--m-accent)]/8 text-[var(--m-accent)]"
                        : "border-[var(--m-border)] text-[var(--m-text-faint)]"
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
                        <p className="px-3 text-[13px] text-[var(--m-text-faint)]">
                          {view === "agent" ? t("sidebar.noAgentSessionsYet") : t("sidebar.noChatsYet")}
                        </p>
                      )}
                      {unfiledConvs.length > 0 && (
                        <div className="mb-3">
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
            const item =
              "flex w-full items-center gap-2.5 rounded-md px-2.5 py-[7px] text-start text-[13px] text-[var(--m-text)] hover:bg-[var(--m-surface-3)]";
            return (
              <div
                ref={actionsMenuRef}
                role="menu"
                aria-label={t("sidebar.moreOptions")}
                className="fixed z-50 w-[184px] rounded-xl border border-[var(--m-border)] bg-[var(--m-surface-2)] p-1.5 shadow-2xl"
                style={{ left: actionsMenu.x, top: actionsMenu.top, bottom: actionsMenu.bottom }}
              >
                <button
                  type="button"
                  role="menuitem"
                  className={item}
                  onClick={() => {
                    setActionsMenu(null);
                    setRenamingConvId(conv.id);
                    setConvRenameValue(conv.name || "");
                  }}
                >
                  <PencilIcon className="h-4 w-4 text-[var(--m-text-muted)]" />
                  {t("sidebar.rename")}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className={item}
                  onClick={() => { setActionsMenu(null); onPinConversation(conv.id, !conv.pinned); }}
                >
                  <PinIcon className="h-4 w-4 text-[var(--m-text-muted)]" />
                  {conv.pinned ? t("sidebar.unpin") : t("sidebar.pin")}
                </button>
                {(folders.some((f) => f.id !== conv.folderId) || conv.folderId) && (
                  <div role="group" aria-label={t("sidebar.moveTo")} className="mt-1 max-h-[204px] overflow-y-auto border-t border-[var(--m-border)] pt-1">
                    <p aria-hidden className="px-2.5 py-1 text-[12px] text-[var(--m-text-faint)]">{t("sidebar.moveTo")}</p>
                    {folders.filter((f) => f.id !== conv.folderId).map((folder) => (
                      <button key={folder.id} type="button" role="menuitem" className={item} onClick={() => { onMoveConversation(conv.id, folder.id); setActionsMenu(null); }}>
                        <span className="truncate">{folder.name}</span>
                      </button>
                    ))}
                    {conv.folderId && (
                      <button type="button" role="menuitem" className={item} onClick={() => { onMoveConversation(conv.id, null); setActionsMenu(null); }}>
                        {t("sidebar.removeFromFolder")}
                      </button>
                    )}
                  </div>
                )}
                <div className="mx-2.5 my-1 h-px bg-[var(--m-border)]" />
                <button
                  type="button"
                  role="menuitem"
                  className={`${item} text-[var(--m-danger)] hover:bg-[var(--m-danger)]/10`}
                  onClick={() => { setActionsMenu(null); setPendingDelete({ kind: "chat", id: conv.id, name: conv.name }); }}
                >
                  <TrashIcon className="h-4 w-4" />
                  {t("sidebar.delete")}
                </button>
              </div>
            );
          })()}

          {/* Context menu */}
          {contextMenu && (
            <div
              ref={contextMenuRef}
              className="fixed z-50 min-w-[160px] overflow-hidden rounded-md border border-[var(--m-border)] bg-[var(--m-surface)] py-1 shadow-xl"
              style={{ left: contextMenu.x, top: contextMenu.y }}
            >
              {contextMenu.kind === "conversation" && (
                <>
                  <p className="px-3 py-1.5 text-[12px] uppercase tracking-wider text-[var(--m-text-faint)]">{t("sidebar.moveTo")}</p>
                  {folders.map((folder) => (
                    <button
                      key={folder.id}
                      type="button"
                      className="flex w-full items-center gap-2 px-3 py-1.5 text-start text-[12px] text-[var(--m-text-muted)] hover:bg-[var(--m-surface-2)] hover:text-[var(--m-text)]"
                      onClick={() => { onMoveConversation(contextMenu.convId, folder.id); setContextMenu(null); }}
                    >
                      {folder.name}
                    </button>
                  ))}
                  {(() => {
                    const conv = conversations.find((c) => c.id === contextMenu.convId);
                    return conv?.folderId ? (
                      <button
                        type="button"
                        className="flex w-full items-center gap-2 px-3 py-1.5 text-start text-[12px] text-[var(--m-text-muted)] hover:bg-[var(--m-surface-2)] hover:text-[var(--m-text)]"
                        onClick={() => { onMoveConversation(contextMenu.convId, null); setContextMenu(null); }}
                      >
                        {t("sidebar.removeFromFolder")}
                      </button>
                    ) : null;
                  })()}
                  {folders.length === 0 && (
                    <p className="px-3 py-1.5 text-[12px] text-[var(--m-text-faint)]">{t("sidebar.noFoldersYet")}</p>
                  )}
                </>
              )}
              {contextMenu.kind === "folder" && (
                <>
                  <button
                    type="button"
                    className="flex w-full items-center gap-2 px-3 py-1.5 text-start text-[12px] text-[var(--m-text-muted)] hover:bg-[var(--m-surface-2)] hover:text-[var(--m-text)]"
                    onClick={() => {
                      const folder = folders.find((f) => f.id === contextMenu.folderId);
                      if (folder) { setRenamingFolderId(folder.id); setRenameValue(folder.name); }
                      setContextMenu(null);
                    }}
                  >
                    {t("sidebar.rename")}
                  </button>
                  <button
                    type="button"
                    className="flex w-full items-center gap-2 px-3 py-1.5 text-start text-[12px] text-[var(--m-danger)] hover:bg-[var(--m-surface-2)] hover:text-[var(--m-danger)]"
                    onClick={() => {
                      const folder = folders.find((f) => f.id === contextMenu.folderId);
                      setPendingDelete({ kind: "folder", id: contextMenu.folderId, name: folder?.name ?? "" });
                      setContextMenu(null);
                    }}
                  >
                    {t("sidebar.deleteFolder")}
                  </button>
                </>
              )}
            </div>
          )}

          {pendingDelete && (
            <ConfirmDeleteDialog
              title={pendingDelete.kind === "chat"
                ? t("sidebar.confirmDeleteChat", { name: pendingDelete.name })
                : t("sidebar.confirmDeleteFolder", { name: pendingDelete.name })}
              hint={pendingDelete.kind === "chat" ? t("sidebar.confirmDeleteChatHint") : t("sidebar.confirmDeleteFolderHint")}
              confirmLabel={pendingDelete.kind === "chat" ? t("sidebar.delete") : t("sidebar.deleteFolder")}
              cancelLabel={t("sidebar.cancel")}
              onCancel={() => setPendingDelete(null)}
              onConfirm={() => {
                if (pendingDelete.kind === "chat") onDeleteConversation(pendingDelete.id);
                else onDeleteFolder(pendingDelete.id);
                setPendingDelete(null);
              }}
            />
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
  );
}

/** "Delete X?" with Cancel / Delete. Escape cancels; Cancel has focus, so Enter doesn't delete by accident. */
function ConfirmDeleteDialog({
  title, hint, confirmLabel, cancelLabel, onConfirm, onCancel,
}: {
  title: string; hint: string; confirmLabel: string; cancelLabel: string; onConfirm: () => void; onCancel: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onCancel(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40" onMouseDown={onCancel}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-delete-title"
        aria-describedby="confirm-delete-hint"
        className="w-[340px] rounded-lg border border-[var(--m-border)] bg-[var(--m-surface)] p-4 shadow-xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <h2 id="confirm-delete-title" className="text-[13px] font-medium text-[var(--m-text)]">{title}</h2>
        <p id="confirm-delete-hint" className="mt-1.5 text-[12px] leading-4 text-[var(--m-text-muted)]">{hint}</p>
        <div className="mt-4 flex justify-end gap-2">
          <button
            ref={cancelRef}
            type="button"
            className="rounded-md border border-[var(--m-border)] px-3 py-1.5 text-[12px] text-[var(--m-text)] hover:bg-[var(--m-surface-2)]"
            onClick={onCancel}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            className="rounded-md bg-red-700 px-3 py-1.5 text-[12px] font-medium text-white hover:bg-red-800"
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
