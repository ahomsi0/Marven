"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useT } from "@/lib/i18n";
import { IconButton } from "../IconButton";
import { Icon } from "../Icons";
import {
  hostOf, isWebUrl, normalizeBrowserInput, type BrowserBridge, type BrowserSnapshot, type BrowserTab, type Suggestion,
} from "@/lib/inAppBrowser";

interface Row {
  kind: Suggestion["kind"] | "search";
  url: string;
  title: string;
}

interface AddressBarProps {
  bridge: BrowserBridge | null;
  tab: BrowserTab | null;
  searchEngine: BrowserSnapshot["searchEngine"];
  bookmarkVersion: number;
  onSuggestingChange: (open: boolean) => void;
}

export function AddressBar({ bridge, tab, searchEngine, bookmarkVersion, onSuggestingChange }: AddressBarProps) {
  const { t } = useT();
  const inputRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [editing, setEditing] = useState(false);
  // Suggestions only open once the user types, not on focus or Cmd+L, so
  // clicking into the bar doesn't freeze the page behind it.
  const [dirty, setDirty] = useState(false);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [highlight, setHighlight] = useState(-1);
  const [bookmarked, setBookmarked] = useState(false);
  const url = tab?.url ?? "";
  const web = isWebUrl(url);
  const urlRef = useRef(url);
  const listId = useId();

  useEffect(() => {
    urlRef.current = url;
  }, [url]);

  useEffect(() => {
    if (!editing) setText(web ? url : "");
  }, [url, web, editing]);

  useEffect(() => {
    if (!bridge || !web) {
      setBookmarked(false);
      return;
    }
    let live = true;
    void bridge.isBookmarked(url).then((value) => {
      if (live) setBookmarked(value);
    });
    return () => {
      live = false;
    };
  }, [bridge, url, web, bookmarkVersion]);

  useEffect(() => {
    if (!bridge) return;
    return bridge.onFocusAddress(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
  }, [bridge]);

  const query = editing && dirty ? text.trim() : "";
  useEffect(() => {
    if (!bridge || !query) {
      setSuggestions([]);
      return;
    }
    let live = true;
    const timer = window.setTimeout(() => {
      void bridge.suggest(query).then((list) => {
        if (!live) return;
        setSuggestions(list);
        setHighlight(-1);
      });
    }, 80);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [bridge, query]);

  const rows: Row[] = query
    ? [...suggestions, { kind: "search", url: searchEngine.searchUrl + encodeURIComponent(query), title: t("browser.searchFor", { engine: searchEngine.name, query }) }]
    : [];
  const open = rows.length > 0;

  useEffect(() => {
    onSuggestingChange(open);
  }, [open, onSuggestingChange]);

  function go(target: string | null) {
    const next = target ?? normalizeBrowserInput(text, searchEngine.searchUrl);
    if (!next || !bridge) return;
    setEditing(false);
    setDirty(false);
    inputRef.current?.blur();
    if (tab) void bridge.navigate(tab.id, next);
    else void bridge.newTab(next);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown" && open) {
      e.preventDefault();
      setHighlight((h) => (h + 1) % rows.length);
    } else if (e.key === "ArrowUp" && open) {
      e.preventDefault();
      setHighlight((h) => (h <= 0 ? rows.length - 1 : h - 1));
    } else if (e.key === "Escape") {
      e.preventDefault();
      setEditing(false);
      e.currentTarget.blur();
    }
  }

  const blockedLabel = tab?.blockingEnabled ? t("browser.blocked", { count: tab.blocked }) : t("browser.blockingOff");

  return (
    <form
      className="relative mx-1 min-w-0 flex-1"
      onSubmit={(e) => {
        e.preventDefault();
        go(highlight >= 0 && highlight < rows.length ? rows[highlight].url : null);
      }}
    >
      <div className="@container on-raised flex h-8 items-center gap-0.5 rounded-md border border-transparent bg-[var(--m-surface-2)] ps-2.5 pe-px transition-colors focus-within:border-[var(--m-accent)]">
        {url.startsWith("https://") && !editing && (
          <span role="img" aria-label={t("browser.secure")} className="me-1 hidden shrink-0 text-[var(--m-text-faint)] @[12rem]:block">
            <Icon name="lock" className="h-3.5 w-3.5" />
          </span>
        )}
        <input
          ref={inputRef}
          dir="ltr"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setEditing(true);
            setDirty(true);
            setHighlight(-1);
          }}
          onFocus={(e) => {
            setEditing(true);
            setDirty(false);
            e.currentTarget.select();
          }}
          onBlur={() => {
            setEditing(false);
            setDirty(false);
          }}
          onKeyDown={onKeyDown}
          placeholder={t("browser.address")}
          role="combobox"
          aria-label={t("browser.address")}
          aria-expanded={open}
          aria-controls={listId}
          aria-activedescendant={open && highlight >= 0 && highlight < rows.length ? `${listId}-${highlight}` : undefined}
          aria-autocomplete="list"
          spellCheck={false}
          className="min-w-0 flex-1 bg-transparent text-ui text-[var(--m-text)] outline-none placeholder:text-[var(--m-text-faint)]"
        />
        {tab && web && !editing && (
          <>
            <button
              type="button"
              onClick={() => bridge?.setBlocking(hostOf(url), !tab.blockingEnabled)}
              title={tab.blockingEnabled ? `${blockedLabel}. ${t("browser.blockedHint")}` : blockedLabel}
              aria-label={blockedLabel}
              aria-pressed={tab.blockingEnabled}
              className={`flex h-7 min-w-7 shrink-0 items-center justify-center gap-1 rounded-md px-1 text-caption tabular-nums transition-colors hover:bg-[var(--m-surface-3)] ${
                tab.blockingEnabled ? "text-[var(--m-success)]" : "text-[var(--m-text-faint)]"
              }`}
            >
              <Icon name="shield-check" />
              {tab.blockingEnabled && tab.blocked > 0 && <span>{tab.blocked}</span>}
            </button>
            <IconButton
              icon={bookmarked ? "star-fill" : "star"}
              label={bookmarked ? t("browser.removeBookmark") : t("browser.bookmarkPage")}
              aria-pressed={bookmarked}
              onClick={() => {
                if (!bridge) return;
                const target = url;
                void bridge.toggleBookmark(target, tab.title).then((value) => {
                  if (urlRef.current === target) setBookmarked(value);
                });
              }}
            />
          </>
        )}
      </div>

      {open && (
        <ul
          id={listId}
          role="listbox"
          className="pop-in absolute start-0 top-full z-30 mt-1.5 w-full min-w-60 overflow-hidden rounded-xl border border-[var(--m-border-subtle)] bg-[var(--m-surface-2)] p-1 shadow-2xl"
        >
          {rows.map((row, i) => (
            <li
              key={`${row.kind}:${row.url}`}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === highlight}
              onMouseDown={(e) => {
                e.preventDefault();
                go(row.url);
              }}
              onMouseEnter={() => setHighlight(i)}
              className={`flex cursor-default items-center gap-2 rounded-lg px-2.5 py-1.5 text-ui ${
                i === highlight ? "bg-[var(--m-surface-3)]" : ""
              }`}
            >
              <Icon name={row.kind === "bookmark" ? "star" : row.kind === "history" ? "clock" : "magnifying-glass"} className="h-3.5 w-3.5 text-[var(--m-text-faint)]" />
              <span className="min-w-0 truncate text-[var(--m-text)]">{row.title || row.url}</span>
              {row.kind !== "search" && (
                <span dir="ltr" className="min-w-0 shrink truncate text-caption text-[var(--m-text-faint)]">
                  {hostOf(row.url)}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </form>
  );
}
