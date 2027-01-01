"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import type { WorkspaceFile } from "@/types";
import { useT } from "@/lib/i18n";
import { useOverlayGuard } from "@/lib/overlays";
import { DIALOG_BOX, DIALOG_SHADE } from "./AlertDialog";
import { PALETTE_BAR, PALETTE_EMPTY, PALETTE_FOOT, PALETTE_INPUT, PALETTE_ROW } from "./CommandPalette";
import { IconButton } from "./IconButton";
import { Icon } from "./Icons";

interface QuickOpenModalProps {
  files: WorkspaceFile[];
  onOpen: (path: string) => void;
  onClose: () => void;
}

function getFileExt(name: string) {
  return name.split(".").pop()?.toLowerCase() ?? "";
}

function FileTypeBadge({ name }: { name: string }) {
  const ext = getFileExt(name);
  const map: Record<string, { label: string; color: string }> = {
    ts: { label: "TS", color: "#3b82f6" },
    tsx: { label: "TS", color: "#3b82f6" },
    js: { label: "JS", color: "#eab308" },
    jsx: { label: "JS", color: "#eab308" },
    html: { label: "<>", color: "#e67e22" },
    css: { label: "#", color: "#ec4899" },
    scss: { label: "#", color: "#ec4899" },
    json: { label: "{}", color: "#eab308" },
    md: { label: "MD", color: "#5b9cf6" },
    mdx: { label: "MD", color: "#5b9cf6" },
    py: { label: "PY", color: "#3b82f6" },
  };
  const entry = map[ext];
  return (
    <span
      className="w-7 shrink-0 font-mono text-caption font-semibold"
      style={{ color: entry ? `color-mix(in srgb, ${entry.color} 60%, var(--m-text))` : "var(--m-text-faint)" }}
    >
      {entry?.label ?? (ext ? ext.toUpperCase().slice(0, 3) : "·")}
    </span>
  );
}

function scoreMatch(query: string, file: WorkspaceFile): number {
  const q = query.toLowerCase();
  const name = file.name.toLowerCase();
  const path = file.path.toLowerCase();
  if (name.includes(q)) return q.length / name.length;
  if (path.includes(q)) return q.length / path.length / 2;
  return -1;
}

export function QuickOpenModal({ files, onOpen, onClose }: QuickOpenModalProps) {
  useOverlayGuard();
  const { t } = useT();
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const filtered = query.trim()
    ? files
        .map((f) => ({ file: f, score: scoreMatch(query, f) }))
        .filter(({ score }) => score >= 0)
        .sort((a, b) => b.score - a.score)
        .map(({ file }) => file)
    : files.slice(0, 50);

  // Reset selection when query changes
  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  // Scroll selected item into view
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const item = list.children[selectedIndex] as HTMLElement | undefined;
    item?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIndex((i) => Math.min(i + 1, filtered.length - 1));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIndex((i) => Math.max(i - 1, 0));
      } else if (e.key === "Enter") {
        e.preventDefault();
        const f = filtered[selectedIndex];
        if (f) {
          onOpen(f.path);
          onClose();
        }
      }
    },
    [filtered, selectedIndex, onOpen, onClose],
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[15vh]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {/* Backdrop */}
      <div className={`pointer-events-none ${DIALOG_SHADE}`} />

      {/* Modal */}
      <div role="dialog" aria-modal="true" aria-label={t("panels.quickOpen.title")} className={`${DIALOG_BOX} max-w-xl overflow-hidden`}>
        {/* Search input */}
        <div className={PALETTE_BAR}>
          <Icon name="magnifying-glass" className="text-[var(--m-text-faint)]" />
          <input
            ref={inputRef}
            autoFocus
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={t("panels.quickOpen.placeholder")}
            className={PALETTE_INPUT}
          />
          <IconButton icon="x" label={t("palette.close")} onClick={onClose} />
        </div>

        {/* File list */}
        <div
          ref={listRef}
          className="max-h-[min(400px,60vh)] overflow-y-auto p-1.5"
        >
          {filtered.length === 0 ? (
            <div className={PALETTE_EMPTY}>
              {t("panels.quickOpen.none", { query })}
            </div>
          ) : (
            filtered.map((f, idx) => {
              const isSelected = idx === selectedIndex;
              return (
                <button
                  key={f.path}
                  type="button"
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={() => { onOpen(f.path); onClose(); }}
                  className={`${PALETTE_ROW} items-center gap-2.5 ${isSelected ? "bg-[var(--m-surface-2)]" : ""}`}
                >
                  <FileTypeBadge name={f.name} />
                  <span className="max-w-[60%] shrink-0 truncate text-row text-[var(--m-text)]">{f.name}</span>
                  <span className="truncate text-caption text-[var(--m-text-faint)]"><bdi>{f.path}</bdi></span>
                </button>
              );
            })
          )}
        </div>

        {/* Footer hint */}
        <div className={PALETTE_FOOT}>
          <span><kbd className="font-sans text-[var(--m-text-muted)]">↑↓</kbd> {t("palette.navigate")}</span>
          <span><kbd className="font-sans text-[var(--m-text-muted)]">↵</kbd> {t("panels.quickOpen.open")}</span>
          <span><kbd className="font-sans text-[var(--m-text-muted)]">esc</kbd> {t("palette.dismiss")}</span>
        </div>
      </div>
    </div>
  );
}
