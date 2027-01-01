"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useT } from "@/lib/i18n";
import { isWebUrl, type BrowserBridge, type BrowserDownload, type BrowserSnapshot, type BrowserTab } from "@/lib/inAppBrowser";
import { ATTACH_PAGE_EVENT, type PageAttachDetail } from "@/lib/pageAttachment";
import { IconButton } from "../IconButton";
import { MarvenLogo } from "../MarvenLogo";
import { AddressBar } from "./AddressBar";
import { AskMenu, type AskKind } from "./AskMenu";
import { BookmarksMenu } from "./BookmarksMenu";
import { DownloadsMenu } from "./DownloadsMenu";
import { useDismiss, type DismissReason } from "./useDismiss";

type Menu = "ask" | "bookmarks" | "downloads" | null;

interface ToolbarProps {
  bridge: BrowserBridge | null;
  tab: BrowserTab | null;
  downloads: BrowserDownload[];
  searchEngine: BrowserSnapshot["searchEngine"];
  expanded: boolean;
  onToggleExpand: () => void;
  onClose: () => void;
  onMenuChange: (open: boolean) => void;
}

export function Toolbar({ bridge, tab, downloads, searchEngine, expanded, onToggleExpand, onClose, onMenuChange }: ToolbarProps) {
  const { t } = useT();
  const [menu, setMenu] = useState<Menu>(null);
  const [suggesting, setSuggesting] = useState(false);
  const [bookmarkVersion, setBookmarkVersion] = useState(0);
  const menusRef = useRef<HTMLDivElement>(null);
  const downloadsButtonRef = useRef<HTMLButtonElement>(null);
  const bookmarksButtonRef = useRef<HTMLButtonElement>(null);
  const askButtonRef = useRef<HTMLButtonElement>(null);
  const [askBusy, setAskBusy] = useState(false);
  const [askFailed, setAskFailed] = useState(false);
  // Escape returns focus to the button that opened the menu; a click
  // elsewhere leaves focus wherever the user clicked.
  const closeMenu = useCallback(
    (reason: DismissReason) => {
      if (reason === "escape") {
        const button =
          menu === "downloads" ? downloadsButtonRef.current : menu === "ask" ? askButtonRef.current : bookmarksButtonRef.current;
        button?.focus();
      }
      setMenu(null);
    },
    [menu],
  );
  useDismiss(menusRef, menu !== null, closeMenu);

  useEffect(() => {
    onMenuChange(menu !== null || suggesting);
  }, [menu, suggesting, onMenuChange]);

  // "Ask Marven": read the page and hand it to the chat input (InputBar
  // listens for ATTACH_PAGE_EVENT). The chat is hidden while the browser is
  // expanded, so go back to the side panel first.
  const canAsk = !!bridge && !!tab && isWebUrl(tab.url) && !tab.error;

  useEffect(() => {
    setAskFailed(false);
  }, [menu, tab?.id, tab?.url]);

  // The page went away (error, blank tab) while the menu was open.
  useEffect(() => {
    if (!canAsk) setMenu((m) => (m === "ask" ? null : m));
  }, [canAsk]);

  const toggle = (next: Exclude<Menu, null>) => setMenu((m) => (m === next ? null : next));
  const askMarven = async (kind: AskKind) => {
    if (!bridge || !tab || askBusy) return;
    setAskBusy(true);
    setAskFailed(false);
    const page = await bridge.extractPage(tab.id).catch(() => null);
    setAskBusy(false);
    if (!page) {
      setAskFailed(true);
      return;
    }
    const detail: PageAttachDetail = kind === "summarise" ? { ...page, prompt: t("browser.summarisePrompt") } : page;
    setMenu(null);
    if (expanded) onToggleExpand();
    window.dispatchEvent(new CustomEvent<PageAttachDetail>(ATTACH_PAGE_EVENT, { detail }));
  };
  const active = downloads.filter((d) => d.state === "progressing");
  const totals = active.reduce((acc, d) => ({ got: acc.got + d.receivedBytes, all: acc.all + d.totalBytes }), { got: 0, all: 0 });
  const progress = totals.all > 0 ? totals.got / totals.all : 0;

  return (
    <div className="relative flex h-11 shrink-0 items-center gap-0.5 border-b border-[var(--m-border-subtle)] px-2">
      <IconButton icon="arrow-left" iconClassName="rtl:-scale-x-100" label={t("browser.back")} disabled={!tab?.canGoBack} onClick={() => tab && bridge?.command(tab.id, "back")} />
      <IconButton icon="arrow-right" iconClassName="rtl:-scale-x-100" label={t("browser.forward")} disabled={!tab?.canGoForward} onClick={() => tab && bridge?.command(tab.id, "forward")} />
      <IconButton
        icon={tab?.loading ? "x" : "arrow-clockwise"}
        label={tab?.loading ? t("browser.stop") : t("browser.reload")}
        disabled={!tab}
        onClick={() => tab && bridge?.command(tab.id, tab.loading ? "stop" : "reload")}
      />

      <AddressBar key={tab?.id ?? "none"} bridge={bridge} tab={tab} searchEngine={searchEngine} bookmarkVersion={bookmarkVersion} onSuggestingChange={setSuggesting} />

      {/* The menus line up with the end of this group, so they fit in a narrow panel. */}
      <div ref={menusRef} className="relative flex items-center gap-0.5">
        <button
          ref={askButtonRef}
          type="button"
          className="icon-button h-7 w-7"
          disabled={!canAsk}
          onClick={() => toggle("ask")}
          aria-haspopup="menu"
          aria-expanded={menu === "ask"}
          aria-label={t("browser.askMarven")}
          title={t("browser.askMarven")}
        >
          <MarvenLogo size={16} decorative />
        </button>
        {menu === "ask" && canAsk && <AskMenu busy={askBusy} failed={askFailed} onPick={(kind) => void askMarven(kind)} />}
        <span className="relative flex">
          <IconButton ref={downloadsButtonRef} icon="download-simple" label={t("browser.downloads")} disabled={!bridge} onClick={() => toggle("downloads")} aria-expanded={menu === "downloads"} />
          {active.length > 0 && (
            <svg className="pointer-events-none absolute inset-0.5" viewBox="0 0 24 24" aria-hidden>
              <circle cx="12" cy="12" r="10.5" fill="none" stroke="var(--m-accent)" strokeWidth="1.5" strokeDasharray={`${progress * 66} 66`} transform="rotate(-90 12 12)" />
            </svg>
          )}
        </span>
        {menu === "downloads" && bridge && <DownloadsMenu bridge={bridge} downloads={downloads} />}
        <IconButton ref={bookmarksButtonRef} icon="bookmark-simple" label={t("browser.bookmarks")} disabled={!bridge} onClick={() => toggle("bookmarks")} aria-expanded={menu === "bookmarks"} />
        {menu === "bookmarks" && bridge && (
          <BookmarksMenu
            bridge={bridge}
            onOpen={(url) => {
              if (tab) void bridge.navigate(tab.id, url);
              else void bridge.newTab(url);
              setMenu(null);
            }}
            onChanged={() => setBookmarkVersion((v) => v + 1)}
          />
        )}
      </div>

      <IconButton icon={expanded ? "arrows-in" : "arrows-out"} label={expanded ? t("browser.collapse") : t("browser.expand")} pressed={expanded} onClick={onToggleExpand} />
      <IconButton icon="x" label={t("browser.close")} onClick={onClose} />
    </div>
  );
}
