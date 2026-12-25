"use client";

import { useEffect, useImperativeHandle, useMemo, useRef, useState, type ComponentType, type Ref, type RefObject } from "react";
import type { Mention } from "@/types";
import { useT } from "@/lib/i18n";
import { FileIcon, FolderIcon, SearchIcon, GlobeIcon } from "./Icons";

type Category = "file" | "folder" | "codebase" | "web";
type Mode = "all" | Category;

const CATEGORIES: { id: Category; Icon: ComponentType<{ className?: string }> }[] = [
  { id: "file", Icon: FileIcon },
  { id: "folder", Icon: FolderIcon },
  { id: "codebase", Icon: SearchIcon },
  { id: "web", Icon: GlobeIcon },
];

type Row = { kind: "category"; id: Category } | { kind: "file" | "folder"; path: string };

export interface MentionPopupHandle {
  /** Offers a key pressed in the message box to the menu; true when the menu used it. */
  handleKey: (e: { key: string; shiftKey: boolean }) => boolean;
}

interface MentionPopupProps {
  ref?: Ref<MentionPopupHandle>;
  /** Anchor position (viewport coordinates): the menu opens above it. */
  anchor: { x: number; y: number };
  /** The text after "@". */
  query: string;
  workspaceFiles: string[];
  /** The message box: focus moves between it and the menu without closing the menu. */
  boxRef: RefObject<HTMLTextAreaElement | null>;
  onPick: (mention: Mention) => void;
  /** A category was chosen, so the text after "@" has done its job. */
  onClearQuery: () => void;
  onClose: () => void;
}

function deriveFolders(files: string[]): string[] {
  const set = new Set<string>();
  for (const p of files) {
    const segs = p.split("/");
    for (let i = 1; i < segs.length; i++) set.add(segs.slice(0, i).join("/"));
  }
  return Array.from(set).sort();
}

function matching(items: string[], q: string, limit = 50): string[] {
  const lq = q.toLowerCase();
  return items.filter((i) => i.toLowerCase().includes(lq)).slice(0, limit);
}

export function MentionPopup({ ref, anchor, query, workspaceFiles, boxRef, onPick, onClearQuery, onClose }: MentionPopupProps) {
  const { t } = useT();
  const [mode, setMode] = useState<Mode>("all");
  const [highlighted, setHighlighted] = useState(0);
  const [textInput, setTextInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const folders = useMemo(() => deriveFolders(workspaceFiles), [workspaceFiles]);
  const asksForText = mode === "codebase" || mode === "web";

  const rows = useMemo<Row[]>(() => {
    const files = (): Row[] => matching(workspaceFiles, query).map((path) => ({ kind: "file", path }));
    const dirs = (): Row[] => matching(folders, query).map((path) => ({ kind: "folder", path }));
    if (mode === "file") return files();
    if (mode === "folder") return dirs();
    if (mode !== "all") return [];
    const q = query.toLowerCase();
    const categories = CATEGORIES.filter(({ id }) => id.startsWith(q) || t(`agent.mention.${id}`).toLowerCase().startsWith(q));
    // Typing after "@" looks through the files right away, without choosing "File" first.
    return [...categories.map(({ id }): Row => ({ kind: "category", id })), ...(q ? [...files(), ...dirs()] : [])];
  }, [mode, query, workspaceFiles, folders, t]);

  useEffect(() => { setHighlighted(0); }, [mode, query]);
  useEffect(() => { if (asksForText) inputRef.current?.focus(); }, [asksForText]);
  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [highlighted]);

  function choose(row: Row) {
    if (row.kind !== "category") return onPick({ kind: row.kind, path: row.path });
    onClearQuery();
    setMode(row.id);
  }

  function back() {
    boxRef.current?.focus();
    setMode("all");
    setTextInput("");
    setError(null);
  }

  useImperativeHandle(ref, () => ({
    handleKey(e) {
      if (e.key === "Escape") {
        if (mode === "all") onClose();
        else back();
        return true;
      }
      // Nothing to choose from: the key keeps its usual meaning, so Enter sends.
      if (rows.length === 0) return false;
      if (e.key === "ArrowDown") setHighlighted((i) => Math.min(rows.length - 1, i + 1));
      else if (e.key === "ArrowUp") setHighlighted((i) => Math.max(0, i - 1));
      else if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey) choose(rows[Math.min(highlighted, rows.length - 1)]);
      else return false;
      return true;
    },
  }));

  function commitText() {
    const v = textInput.trim();
    if (mode === "codebase") {
      if (!v) return setError(t("agent.mention.queryRequired"));
      onPick({ kind: "codebase", query: v });
    } else {
      if (!/^https?:\/\/\S+$/i.test(v)) return setError(t("agent.mention.badUrl"));
      onPick({ kind: "web", url: v });
    }
  }

  if (mode === "all" && rows.length === 0) return null;

  const heading = mode === "file" || mode === "folder" ? t(`agent.mention.${mode}Filter`) : t("agent.mention.title");

  return (
    <div
      role="dialog"
      data-mention-menu=""
      aria-label={t("agent.mention.title")}
      // A click must not take the focus from the message box: that closes the menu.
      onMouseDown={(e) => { if (e.target !== inputRef.current) e.preventDefault(); }}
      onBlur={(e) => {
        const to = e.relatedTarget as Node | null;
        if (to !== boxRef.current && !e.currentTarget.contains(to)) onClose();
      }}
      style={{
        left: Math.max(8, Math.min(anchor.x, window.innerWidth - 328)),
        top: Math.max(8, anchor.y - 8),
        maxHeight: Math.max(80, Math.min(320, anchor.y - 16)),
      }}
      className="fixed z-[1000] w-80 -translate-y-full overflow-y-auto rounded-md border border-[var(--m-border)] bg-[var(--m-surface)] p-1.5 text-[13px] text-[var(--m-text)] shadow-lg"
    >
      {asksForText ? (
        <div className="p-2">
          <label htmlFor="mention-text" className="mb-1.5 block text-[12px] text-[var(--m-text-muted)]">
            {t(`agent.mention.${mode}Label`)}
          </label>
          <input
            id="mention-text"
            ref={inputRef}
            dir="auto"
            value={textInput}
            onChange={(e) => { setTextInput(e.target.value); setError(null); }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Enter") { e.preventDefault(); commitText(); }
              else if (e.key === "Escape") { e.preventDefault(); back(); }
            }}
            placeholder={mode === "codebase" ? t("agent.mention.codebasePlaceholder") : "https://…"}
            className="w-full rounded border border-[var(--m-border)] bg-[var(--m-bg)] px-2 py-1.5 outline-none placeholder:text-[var(--m-text-faint)] focus:border-[var(--m-accent)]/60"
          />
          {error && <p role="alert" className="mt-1.5 text-[12px] text-[var(--m-danger)]">{error}</p>}
          <p className="mt-1.5 text-[12px] text-[var(--m-text-faint)]">{t("agent.mention.textHint")}</p>
        </div>
      ) : (
        <>
          <p className="px-2 py-1 text-[12px] text-[var(--m-text-muted)]">{heading}</p>
          {rows.length === 0 && <p className="p-2 text-[var(--m-text-muted)]">{t(`agent.mention.${mode as "file" | "folder"}None`)}</p>}
          <div ref={listRef} role="listbox" aria-label={heading}>
            {rows.map((row, i) => {
              const Icon = row.kind === "category" ? CATEGORIES.find((c) => c.id === row.id)!.Icon : row.kind === "file" ? FileIcon : FolderIcon;
              return (
                <div
                  key={row.kind === "category" ? row.id : `${row.kind}:${row.path}`}
                  role="option"
                  aria-selected={i === highlighted}
                  // Move, not enter: scrolling the list under a still pointer must not change the choice.
                  onMouseMove={() => setHighlighted(i)}
                  onClick={() => choose(row)}
                  className={`flex cursor-pointer items-center gap-2 rounded px-2.5 py-1.5 ${i === highlighted ? "bg-[var(--m-surface-3)]" : ""}`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0 text-[var(--m-text-muted)]" />
                  {row.kind === "category" ? (
                    <>
                      <span className="min-w-[70px] font-medium">{t(`agent.mention.${row.id}`)}</span>
                      <span className="truncate text-[var(--m-text-muted)]">{t(`agent.mention.${row.id}Hint`)}</span>
                    </>
                  ) : (
                    <span dir="ltr" title={row.path} className="truncate">{row.path}</span>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
