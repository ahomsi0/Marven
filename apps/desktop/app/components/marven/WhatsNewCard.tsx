"use client";

import { useEffect, useRef, useState } from "react";
import packageJson from "@/package.json";
import { getRelease } from "@/lib/changelog";
import type { ChangeTag } from "@/lib/changelog";
import { IconButton } from "./IconButton";
import { useT } from "@/lib/i18n";
import { useOverlayGuard } from "@/lib/overlays";
import { loadProfile } from "@/lib/userProfile";

const STORAGE_KEY = "marven_last_seen_version";

// Colour config for each tag type
const TAG_STYLE: Record<ChangeTag, { style: string; label: string }> = {
  new: { style: "bg-[var(--m-success)]/10 text-[var(--m-success)]", label: "New" },
  fix: { style: "bg-[var(--m-warn)]/10 text-[var(--m-warn)]", label: "Fixed" },
  imp: { style: "bg-[var(--m-cloud)]/10 text-[var(--m-cloud)]", label: "Better" },
};

export function WhatsNewCard() {
  const { t } = useT();
  const [visible, setVisible] = useState(false);
  const [dismissing, setDismissing] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const version = packageJson.version;
  const release = getRelease(version);

  useEffect(() => {
    if (!release) return;
    const seen = localStorage.getItem(STORAGE_KEY);
    if (seen === version) return;
    // Nothing is new to someone who has just installed Marven.
    if (!seen && !loadProfile()) localStorage.setItem(STORAGE_KEY, version);
    else setVisible(true);
  }, [version, release]);

  useEffect(() => () => { if (timerRef.current) clearTimeout(timerRef.current); }, []);

  // The card sits at the end side, where the browser panel is; the native page
  // would draw over it, so the browser hides while the card is shown.
  useOverlayGuard(visible && !!release);

  function dismiss() {
    setDismissing(true);
    localStorage.setItem(STORAGE_KEY, version);
    timerRef.current = setTimeout(() => setVisible(false), 150);
  }

  if (!visible || !release) return null;

  return (
    <div
      className={`fixed end-5 top-24 on-raised z-50 flex w-80 max-w-[calc(100vw-2.5rem)] max-h-[calc(100vh-17rem)] flex-col rounded-xl border border-[var(--m-border-subtle)] bg-[var(--m-surface-2)] shadow-2xl transition-all duration-150 ${
        dismissing ? "opacity-0 -translate-y-1" : "opacity-100 translate-y-0"
      }`}
      style={{ animation: dismissing ? undefined : "whatsNewIn 0.2s ease-out" }}
    >
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 pb-1 pe-1.5 ps-3.5 pt-1.5">
        <span className="truncate text-row font-semibold text-[var(--m-text)]">{t("whatsNew.title", { version })}</span>
        <IconButton icon="x" label={t("common.dismiss")} onClick={dismiss} />
      </div>

      {/* Items — scroll when the release is taller than the window */}
      <div dir="ltr" lang="en" className="flex min-h-0 flex-col gap-2.5 overflow-y-auto px-3.5 pb-3.5 pt-1">
        {release.items.map((item, i) => {
          const s = TAG_STYLE[item.tag];
          return (
            <div key={i} className="flex items-start gap-2.5">
              <span
                className={`mt-px w-12 shrink-0 rounded-sm text-center text-caption font-medium ${s.style}`}
              >
                {s.label}
              </span>
              <span className="min-w-0 break-words text-ui text-[var(--m-text)]">{item.label}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
