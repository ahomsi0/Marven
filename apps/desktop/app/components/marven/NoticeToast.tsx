"use client";

import { useEffect, useRef, useState } from "react";
import { useT } from "@/lib/i18n";
import { useOverlayGuard } from "@/lib/overlays";
import { NOTICE_EVENT, type Notice } from "@/lib/notices";

const VISIBLE_MS = 10_000;

/** Shows the latest notice from lib/notices.ts, with its action if it has one. Mounted once, in GlobalPanels. */
export function NoticeToast() {
  const { t } = useT();
  const [notice, setNotice] = useState<(Notice & { key: number }) | null>(null);
  // Held open while the pointer or keyboard focus is on it, so the action can't vanish mid-reach.
  const [held, setHeld] = useState(false);
  const keyRef = useRef(0);

  // Like MemoryToast: the in-app browser's native view would draw over it.
  useOverlayGuard(notice !== null);

  useEffect(() => {
    const onNotice = (e: Event) => {
      keyRef.current += 1;
      setHeld(false);
      setNotice({ ...(e as CustomEvent<Notice>).detail, key: keyRef.current });
    };
    window.addEventListener(NOTICE_EVENT, onNotice);
    return () => window.removeEventListener(NOTICE_EVENT, onNotice);
  }, []);

  useEffect(() => {
    if (!notice || held) return;
    const timer = setTimeout(() => setNotice(null), VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [notice, held]);

  if (!notice) return null;
  const { action } = notice;

  return (
    <div
      key={notice.key}
      role={notice.tone === "error" ? "alert" : "status"}
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
      className="fixed bottom-5 end-5 z-[70] flex w-80 max-w-[calc(100vw-2.5rem)] items-start gap-3 rounded-lg border border-[var(--m-border)] bg-[var(--m-surface)] px-3 py-2.5 shadow-2xl"
      style={{ animation: "whatsNewIn 0.2s ease-out" }}
    >
      <p dir="auto" className="min-w-0 flex-1 break-words text-start text-[12px] text-[var(--m-text)]">
        {notice.text}
      </p>
      <div className="flex shrink-0 items-center gap-2 pt-px">
        {action && (
          <button
            type="button"
            onClick={() => {
              setNotice(null);
              action.run();
            }}
            className="text-[11px] font-medium text-[var(--m-accent)] hover:underline"
          >
            {action.label}
          </button>
        )}
        <button
          type="button"
          onClick={() => setNotice(null)}
          aria-label={t("common.dismiss")}
          className="text-base leading-none text-[var(--m-text-faint)] hover:text-[var(--m-text-muted)]"
        >
          ×
        </button>
      </div>
    </div>
  );
}
