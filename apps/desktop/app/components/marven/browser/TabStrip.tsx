"use client";

import { useEffect, useRef, useState } from "react";
import { IconButton } from "../IconButton";
import { Icon } from "../Icons";
import { MarvenLogo } from "../MarvenLogo";
import { useT } from "@/lib/i18n";
import { hostOf, type BrowserBridge, type BrowserSnapshot } from "@/lib/inAppBrowser";

const isMac =
  typeof window !== "undefined" &&
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (window as any).marvenElectron?.platform === "darwin";

export function TabStrip({ bridge, snapshot }: { bridge: BrowserBridge; snapshot: BrowserSnapshot }) {
  const { t } = useT();
  const [dragId, setDragId] = useState<string | null>(null);
  const tabRefs = useRef(new Map<string, HTMLDivElement>());

  // Keep the active tab visible when the strip overflows.
  useEffect(() => {
    if (!snapshot.activeId) return;
    tabRefs.current.get(snapshot.activeId)?.scrollIntoView({ inline: "nearest", block: "nearest" });
  }, [snapshot.activeId]);

  function focusTab(index: number) {
    const tab = snapshot.tabs[index];
    if (!tab) return;
    bridge.activateTab(tab.id);
    tabRefs.current.get(tab.id)?.focus();
  }

  function onTabKeyDown(e: React.KeyboardEvent<HTMLDivElement>, index: number, id: string) {
    const rtl = document.documentElement.dir === "rtl";
    const last = snapshot.tabs.length - 1;
    let next: number | null = null;
    if (e.key === "ArrowLeft") next = rtl ? index + 1 : index - 1;
    else if (e.key === "ArrowRight") next = rtl ? index - 1 : index + 1;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = last;
    if (next !== null) {
      e.preventDefault();
      focusTab(Math.min(Math.max(next, 0), last));
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      bridge.activateTab(id);
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      bridge.closeTab(id);
    }
  }

  return (
    <div
      role="tablist"
      aria-label={t("browser.tabs")}
      onWheel={(e) => {
        // Mouse wheels scroll vertically; move the strip sideways instead
        // (towards the end of the strip in either direction).
        if (e.deltaX !== 0 || e.deltaY === 0) return;
        e.currentTarget.scrollLeft += document.documentElement.dir === "rtl" ? -e.deltaY : e.deltaY;
      }}
      className="flex h-9 shrink-0 items-stretch overflow-x-auto bg-[var(--m-sidebar)] shadow-[inset_0_-1px_0_var(--m-border-subtle)] [scrollbar-width:none]"
    >
      {snapshot.tabs.map((tab, index) => {
        const active = tab.id === snapshot.activeId;
        const label = tab.title || hostOf(tab.url) || t("browser.newTab");
        return (
          <div
            key={tab.id}
            ref={(el) => {
              if (el) tabRefs.current.set(tab.id, el);
              else tabRefs.current.delete(tab.id);
            }}
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            title={tab.agent ? `${label} — ${t("browser.agent.badge")}` : label}
            draggable
            onDragStart={(e) => {
              setDragId(tab.id);
              e.dataTransfer.effectAllowed = "move";
            }}
            onDragOver={(e) => {
              if (dragId) e.preventDefault();
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (dragId && dragId !== tab.id) bridge.moveTab(dragId, index);
              setDragId(null);
            }}
            onDragEnd={() => setDragId(null)}
            onClick={() => bridge.activateTab(tab.id)}
            onAuxClick={(e) => {
              if (e.button === 1) bridge.closeTab(tab.id);
            }}
            onKeyDown={(e) => onTabKeyDown(e, index, tab.id)}
            className={`group flex min-w-[88px] max-w-[200px] flex-1 cursor-default items-center gap-1.5 border-b border-e border-e-[var(--m-border-subtle)] ps-2.5 pe-1 text-ui transition-colors ${
              active
                ? "border-b-transparent bg-[var(--m-bg)] text-[var(--m-text)]"
                : "border-b-[var(--m-border-subtle)] text-[var(--m-text-muted)] hover:bg-[var(--m-surface)] hover:text-[var(--m-text)]"
            } ${tab.agent ? "ring-1 ring-inset ring-[var(--m-accent)]/60" : ""}`}
          >
            {tab.loading ? (
              <Icon name="circle-notch" className="h-3.5 w-3.5 animate-spin" />
            ) : tab.favicon ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={tab.favicon} alt="" className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <Icon name="globe" className="h-3.5 w-3.5" />
            )}
            <span className="min-w-0 flex-1 truncate">{label}</span>
            {tab.agent && (
              <span className="shrink-0" role="img" aria-label={t("browser.agent.badge")}>
                <MarvenLogo size={14} decorative />
              </span>
            )}
            <IconButton
              icon="x"
              label={t("browser.closeTab")}
              tabIndex={-1}
              onClick={(e) => {
                e.stopPropagation();
                bridge.closeTab(tab.id);
              }}
              iconClassName="h-3 w-3"
              className={`!h-6 !w-6 ${active ? "" : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"}`}
            />
          </div>
        );
      })}
      {snapshot.canReopen && (
        <IconButton
          icon="arrow-counter-clockwise"
          iconClassName="rtl:-scale-x-100"
          label={t("browser.reopenTab")}
          title={`${t("browser.reopenTab")} (${isMac ? "⇧⌘T" : "Ctrl+Shift+T"})`}
          onClick={() => bridge.reopenClosedTab()}
          className="ms-1 self-center"
        />
      )}
      <IconButton icon="plus" label={t("browser.newTab")} onClick={() => void bridge.newTab()} className="mx-1 self-center" />
    </div>
  );
}
