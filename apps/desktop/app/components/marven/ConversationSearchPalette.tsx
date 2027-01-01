"use client";

// Cmd+Shift+K palette for searching across every conversation's message
// history. Shows hits as "conversation name → message snippet"; Enter or
// click jumps to that conversation. Independent from the editor's command
// palette so the two don't have to fight over the same shortcut.

import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { useT } from "@/lib/i18n";
import { useOverlayGuard } from "@/lib/overlays";
import type { Conversation } from "@/types";
import { DIALOG_BOX, DIALOG_SHADE } from "./AlertDialog";
import { PALETTE_BAR, PALETTE_EMPTY, PALETTE_FOOT, PALETTE_INPUT, PALETTE_ROW } from "./CommandPalette";
import { IconButton } from "./IconButton";
import { Icon } from "./Icons";

interface ConversationSearchPaletteProps {
  conversations: Conversation[];
  onClose: () => void;
  onJump: (conversationId: string, messageId: string) => void;
}

interface SearchHit {
  convId: string;
  convName: string;
  convMode: "chat" | "agent";
  messageId: string;
  role: "user" | "assistant";
  snippet: string;
  match: { start: number; end: number };
  updatedAt: string;
}

const MAX_RESULTS = 50;
const SNIPPET_LEN = 80;

function buildSnippet(content: string, matchIdx: number, queryLen: number): { snippet: string; match: { start: number; end: number } } {
  // Center the match in the snippet. SNIPPET_LEN chars total.
  const half = Math.floor((SNIPPET_LEN - queryLen) / 2);
  const start = Math.max(0, matchIdx - half);
  const end   = Math.min(content.length, start + SNIPPET_LEN);
  const adjustedStart = Math.max(0, end - SNIPPET_LEN);
  const raw = content.slice(adjustedStart, end);
  const prefix = adjustedStart > 0 ? "…" : "";
  const suffix = end < content.length ? "…" : "";
  return {
    snippet: prefix + raw + suffix,
    match: {
      start: prefix.length + (matchIdx - adjustedStart),
      end:   prefix.length + (matchIdx - adjustedStart) + queryLen,
    },
  };
}

export function ConversationSearchPalette({
  conversations,
  onClose,
  onJump,
}: ConversationSearchPaletteProps) {
  useOverlayGuard();
  const { t } = useT();
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const results: SearchHit[] = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q.length < 2) return [];
    const hits: SearchHit[] = [];
    // Newest conversation first — more likely to be what the user wants
    const ordered = [...conversations].sort((a, b) =>
      (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""),
    );
    for (const conv of ordered) {
      for (const msg of conv.messages) {
        const content = msg.content ?? "";
        if (!content) continue;
        const matchIdx = content.toLowerCase().indexOf(q);
        if (matchIdx === -1) continue;
        const { snippet, match } = buildSnippet(content, matchIdx, q.length);
        hits.push({
          convId: conv.id,
          convName: conv.name,
          convMode: conv.mode ?? "chat",
          messageId: msg.id,
          role: msg.role,
          snippet,
          match,
          updatedAt: conv.updatedAt ?? "",
        });
        if (hits.length >= MAX_RESULTS) break;
      }
      if (hits.length >= MAX_RESULTS) break;
    }
    return hits;
  }, [query, conversations]);

  useEffect(() => { setSelectedIndex(0); }, [query]);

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
        setSelectedIndex((i) => Math.min(i + 1, Math.max(0, results.length - 1)));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIndex((i) => Math.max(i - 1, 0));
      } else if (e.key === "Enter") {
        e.preventDefault();
        const hit = results[selectedIndex];
        if (hit) {
          onJump(hit.convId, hit.messageId);
          onClose();
        }
      }
    },
    [results, selectedIndex, onJump, onClose],
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[12vh]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={`pointer-events-none ${DIALOG_SHADE}`} />

      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("panels.conversations.placeholder").replace(/…$/, "")}
        tabIndex={-1}
        className={`${DIALOG_BOX} max-w-2xl overflow-hidden outline-none`}
      >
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
            placeholder={t("panels.conversations.placeholder")}
            dir="auto"
            className={PALETTE_INPUT}
          />
          <span className="shrink-0 text-caption text-[var(--m-text-faint)]">
            {query.trim().length < 2
              ? ""
              : results.length >= MAX_RESULTS
              ? t("panels.conversations.resultsCapped", { n: results.length })
              : t("panels.conversations.results", { count: results.length })}
          </span>
          <IconButton icon="x" label={t("palette.close")} onClick={onClose} />
        </div>

        {/* Results list */}
        <div ref={listRef} className="max-h-[min(440px,60vh)] overflow-y-auto p-1.5">
          {query.trim().length < 2 ? (
            <div className={PALETTE_EMPTY}>
              {t("panels.conversations.tooShort")}
            </div>
          ) : results.length === 0 ? (
            <div className={PALETTE_EMPTY}>
              {t("panels.conversations.none", { query })}
            </div>
          ) : (
            results.map((hit, idx) => {
              const isSelected = idx === selectedIndex;
              return (
                <button
                  key={`${hit.convId}-${hit.messageId}-${idx}`}
                  type="button"
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={() => { onJump(hit.convId, hit.messageId); onClose(); }}
                  className={`${PALETTE_ROW} items-start gap-2.5 ${isSelected ? "bg-[var(--m-surface-2)]" : ""}`}
                >
                  <span title={t(`panels.conversations.mode.${hit.convMode}`)} className="mt-0.5 shrink-0 text-[var(--m-text-muted)]">
                    <Icon name={hit.convMode === "agent" ? "code" : "chat-circle"} />
                    <span className="sr-only">{t(`panels.conversations.mode.${hit.convMode}`)}</span>
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-2">
                      <span dir="auto" className="truncate text-row text-[var(--m-text)]">{hit.convName || t("sidebar.untitled")}</span>
                      <span className="shrink-0 text-caption text-[var(--m-text-faint)]">{t(`panels.conversations.role.${hit.role}`)}</span>
                    </div>
                    <div className="mt-0.5 truncate text-ui text-[var(--m-text-muted)]">
                      {hit.snippet.slice(0, hit.match.start)}
                      <mark className="rounded-xs bg-[var(--m-accent)]/30 text-[var(--m-text)]">
                        {hit.snippet.slice(hit.match.start, hit.match.end)}
                      </mark>
                      {hit.snippet.slice(hit.match.end)}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Footer hint */}
        <div className={PALETTE_FOOT}>
          <span><kbd className="font-sans text-[var(--m-text-muted)]">↑↓</kbd> {t("palette.navigate")}</span>
          <span><kbd className="font-sans text-[var(--m-text-muted)]">↵</kbd> {t("panels.conversations.jump")}</span>
          <span><kbd className="font-sans text-[var(--m-text-muted)]">esc</kbd> {t("palette.dismiss")}</span>
        </div>
      </div>
    </div>
  );
}
