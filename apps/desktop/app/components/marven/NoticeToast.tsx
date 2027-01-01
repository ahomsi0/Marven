"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { useT } from "@/lib/i18n";
import { useOverlayGuard } from "@/lib/overlays";
import { NOTICE_EVENT, type Notice } from "@/lib/notices";
import { IconButton } from "./IconButton";
import { Icon } from "./Icons";

const VISIBLE_MS = 10_000;
/** More than this at once and the oldest goes, one without an action first. */
const MAX_SHOWN = 4;

type Shown = Notice & { key: number };

const WIDTH = 320;
const GAP = 20;

/**
 * Where the notices go, as the distance from the window's end edge. The in-app
 * browser's page is a native view that would draw over them, so they go beside
 * it; null when there is no room there and the page has to hide.
 */
export function noticeOffset(page: { left: number; right: number } | null, windowWidth: number, rtl: boolean): number | null {
  if (!page || page.right <= page.left) return GAP;
  // The same from both sides: how far the page reaches from the end edge.
  const near = rtl ? page.left : windowWidth - page.right;
  const far = rtl ? page.right : windowWidth - page.left;
  if (near >= WIDTH + 2 * GAP) return GAP;
  return windowWidth - far >= WIDTH + 2 * GAP ? far + GAP : null;
}

function useNoticeOffset(active: boolean): number | null {
  const [offset, setOffset] = useState<number | null>(GAP);
  useLayoutEffect(() => {
    if (!active) return;
    const measure = () => {
      const page = document.querySelector("[data-browser-viewport]")?.getBoundingClientRect() ?? null;
      setOffset(noticeOffset(page, window.innerWidth, document.documentElement.dir === "rtl"));
    };
    measure();
    // The browser can open, close or be resized while a notice shows.
    const poll = window.setInterval(measure, 250);
    return () => window.clearInterval(poll);
  }, [active]);
  return offset;
}

/** Shows the notices from lib/notices.ts, newest at the bottom, below the top bar
 *  so they never cover the message box. Mounted once, in GlobalPanels. */
export function NoticeToast() {
  const [notices, setNotices] = useState<Shown[]>([]);
  const keyRef = useRef(0);

  const offset = useNoticeOffset(notices.length > 0);
  useOverlayGuard(notices.length > 0 && offset === null);

  useEffect(() => {
    const onNotice = (e: Event) => {
      const notice = { ...(e as CustomEvent<Notice>).detail, key: ++keyRef.current };
      setNotices((shown) => {
        // The same message again replaces the first, unless each has its own Undo.
        const rest = shown.filter((n) => n.action || notice.action || n.text !== notice.text);
        if (rest.length >= MAX_SHOWN) rest.splice(Math.max(0, rest.findIndex((n) => !n.action)), 1);
        return [...rest, notice];
      });
    };
    window.addEventListener(NOTICE_EVENT, onNotice);
    return () => window.removeEventListener(NOTICE_EVENT, onNotice);
  }, []);

  const close = useCallback((key: number) => setNotices((shown) => shown.filter((n) => n.key !== key)), []);

  if (notices.length === 0) return null;

  // Over an open dialog, Tab goes back into the dialog rather than behind it.
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "Tab") return;
    const dialog = document.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]');
    const buttons = e.currentTarget.querySelectorAll("button");
    if (!dialog || document.activeElement !== buttons[e.shiftKey ? 0 : buttons.length - 1]) return;
    e.preventDefault();
    dialog.focus();
  }

  return (
    <div
      data-notices
      onKeyDown={onKeyDown}
      style={{ insetInlineEnd: offset ?? GAP }}
      className="pointer-events-none fixed top-14 z-[70] flex w-80 max-w-[calc(100vw-2.5rem)] flex-col gap-2"
    >
      {notices.map((notice) => <NoticeCard key={notice.key} notice={notice} onClose={close} />)}
    </div>
  );
}

function NoticeCard({ notice, onClose }: { notice: Shown; onClose: (key: number) => void }) {
  const { t } = useT();
  // Held open while the pointer or keyboard focus is on it, so the action can't vanish mid-reach.
  const [held, setHeld] = useState(false);
  const { action, key } = notice;

  useEffect(() => {
    if (held) return;
    const timer = setTimeout(() => onClose(key), VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [held, key, onClose]);

  return (
    <div
      role={notice.tone === "error" ? "alert" : "status"}
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
      className="pop-in on-raised pointer-events-auto flex items-start gap-2 rounded-xl border border-[var(--m-border-subtle)] bg-[var(--m-surface-2)] py-1.5 pe-1.5 ps-3.5 shadow-2xl"
    >
      {notice.tone === "error" && <Icon name="warning-circle" className="mt-1.5 text-[var(--m-danger)]" />}
      <p dir="auto" className="min-w-0 flex-1 break-words py-[5px] text-start text-ui text-[var(--m-text)]">
        {notice.text}
      </p>
      <div className="flex shrink-0 items-center gap-0.5">
        {action && (
          <button
            type="button"
            onClick={() => {
              onClose(key);
              action.run();
            }}
            className="h-7 rounded-md px-2 text-ui font-medium text-[var(--m-accent)] transition-colors duration-150 hover:bg-[var(--m-surface-3)] active:bg-[var(--m-border)]"
          >
            {action.label}
          </button>
        )}
        <IconButton icon="x" label={t("common.dismiss")} onClick={() => onClose(key)} />
      </div>
    </div>
  );
}
