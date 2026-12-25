"use client";

import { useEffect, useRef, useState } from "react";
import packageJson from "@/package.json";
import { getRelease } from "@/lib/changelog";
import type { ChangeTag } from "@/lib/changelog";
import { SparkleIcon } from "./Icons";
import { useT } from "@/lib/i18n";
import { useOverlayGuard } from "@/lib/overlays";
import { loadProfile } from "@/lib/userProfile";

const STORAGE_KEY = "marven_last_seen_version";

// Colour config for each tag type
const TAG_STYLE: Record<ChangeTag, { bg: string; text: string; label: string }> = {
  new: { bg: "bg-[var(--m-success)]/10", text: "text-[var(--m-success)]", label: "NEW" },
  fix: { bg: "bg-[var(--m-warn)]/10", text: "text-[var(--m-warn)]", label: "FIX" },
  imp: { bg: "bg-[var(--m-cloud)]/10", text: "text-[var(--m-cloud)]", label: "IMP" },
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
      className={`fixed end-5 top-24 z-50 flex w-64 max-h-[calc(100vh-17rem)] flex-col rounded-lg border border-[var(--m-border)] bg-[var(--m-surface)] shadow-2xl transition-all duration-150 ${
        dismissing ? "opacity-0 -translate-y-1" : "opacity-100 translate-y-0"
      }`}
      style={{ animation: dismissing ? undefined : "whatsNewIn 0.2s ease-out" }}
    >
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between border-b border-[var(--m-border-subtle)] px-3 py-2">
        <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold tracking-wide text-[var(--m-text)]">
          <SparkleIcon className="h-3 w-3 text-[var(--m-accent)]" />
          {t("whatsNew.title", { version })}
        </span>
        <button
          type="button"
          onClick={dismiss}
          className="text-[var(--m-text-faint)] hover:text-[var(--m-text-muted)] text-base leading-none"
          aria-label={t("common.dismiss")}
        >
          ×
        </button>
      </div>

      {/* Items — scroll when the release is taller than the window */}
      <div dir="ltr" lang="en" className="flex min-h-0 flex-col gap-2 overflow-y-auto px-3 py-2.5">
        {release.items.map((item, i) => {
          const s = TAG_STYLE[item.tag];
          return (
            <div key={i} className="flex items-center gap-2">
              <span
                className={`w-11 shrink-0 rounded py-px text-center text-[12px] font-semibold tracking-widest ${s.bg} ${s.text}`}
              >
                {s.label}
              </span>
              <span className="text-[12px] text-[var(--m-text-muted)]">{item.label}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
