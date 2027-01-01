"use client";

import { useEffect, useRef, useState } from "react";
import { useT } from "@/lib/i18n";
import type { BrowserBridge, BrowserTab } from "@/lib/inAppBrowser";
import { IconButton } from "../IconButton";

/**
 * Find in page (⌘F), in a row above the page. Mount it per tab (key by tab
 * id): unmounting ends the search and clears its highlight.
 */
export function FindBar({
  bridge,
  tab,
  focusRequest,
  onClose,
}: {
  bridge: BrowserBridge;
  tab: BrowserTab;
  /** Bumped on every ⌘F, to focus the field again. */
  focusRequest: number;
  onClose: () => void;
}) {
  const { t } = useT();
  const [text, setText] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const tabId = tab.id;

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [focusRequest]);

  useEffect(() => () => bridge.stopFind(tabId), [bridge, tabId]);

  const step = (forward: boolean) => {
    if (text) bridge.find(tabId, text, { forward, again: true });
  };
  const total = tab.find?.total ?? 0;
  const count = !text || !tab.find ? "" : total === 0 ? t("browser.findNone") : t("browser.findCount", { active: tab.find.active, total });

  return (
    <div role="search" className="flex h-10 shrink-0 items-center gap-0.5 border-b border-[var(--m-border-subtle)] px-2">
      <input
        ref={inputRef}
        dir="auto"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          bridge.find(tabId, e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            step(!e.shiftKey);
          } else if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          }
        }}
        placeholder={t("browser.findPlaceholder")}
        aria-label={t("browser.findPlaceholder")}
        className="h-7 min-w-0 flex-1 rounded-md border border-[var(--m-border)] bg-[var(--m-bg)] px-2.5 text-ui text-[var(--m-text)] outline-none transition-colors hover:border-[var(--m-text-faint)] placeholder:text-[var(--m-text-faint)] focus:border-[var(--m-accent)]"
      />
      <span aria-live="polite" className="shrink-0 px-1.5 text-caption tabular-nums text-[var(--m-text-muted)]">
        {count}
      </span>
      <IconButton icon="caret-up" label={t("browser.findPrevious")} onClick={() => step(false)} disabled={total === 0} />
      <IconButton icon="caret-down" label={t("browser.findNext")} onClick={() => step(true)} disabled={total === 0} />
      <IconButton icon="x" label={t("browser.findClose")} onClick={onClose} />
    </div>
  );
}
