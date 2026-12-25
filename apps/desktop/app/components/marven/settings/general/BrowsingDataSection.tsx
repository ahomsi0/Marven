"use client";

import { useState } from "react";
import { useT } from "@/lib/i18n";
import type { BrowserBridge } from "@/lib/inAppBrowser";

// Called by SettingsModal so the "Cleared" state survives switching pages.
export function useBrowsingDataSettings() {
  const [browsingDataState, setBrowsingDataState] = useState<"idle" | "asking" | "clearing" | "cleared">("idle");
  return { browsingDataState, setBrowsingDataState };
}

export type BrowsingDataSettings = ReturnType<typeof useBrowsingDataSettings>;

interface BrowsingDataSectionProps {
  browserBridge: BrowserBridge;
  settings: BrowsingDataSettings;
}

export function BrowsingDataSection({ browserBridge, settings }: BrowsingDataSectionProps) {
  const { t: tr } = useT();
  const { browsingDataState, setBrowsingDataState } = settings;

  async function clear() {
    setBrowsingDataState("clearing");
    try {
      const ok = await browserBridge.clearBrowsingData();
      setBrowsingDataState(ok ? "cleared" : "idle");
    } catch {
      setBrowsingDataState("idle");
    }
  }

  return (
    <div>
      <h3 className="mb-1 text-[13px] font-medium text-[var(--m-text)]">{tr("settings.general.browsingData")}</h3>
      <p className="mb-3 text-[12px] text-[var(--m-text-faint)]">{tr("settings.general.browsingDataHint")}</p>
      {browsingDataState === "asking" ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--m-danger)]/40 bg-[var(--m-danger)]/5 px-3 py-2">
          <span className="text-[12px] text-[var(--m-text)]">{tr("settings.general.clearBrowsingAsk")}</span>
          <div className="flex gap-2">
            <button
              type="button"
              autoFocus
              onClick={() => setBrowsingDataState("idle")}
              className="rounded-md px-2.5 py-1 text-[12px] text-[var(--m-text-muted)] hover:bg-[var(--m-surface-2)] hover:text-[var(--m-text)]"
            >
              {tr("settings.cancel")}
            </button>
            <button
              type="button"
              onClick={() => void clear()}
              className="rounded-md border border-[var(--m-danger)]/40 px-2.5 py-1 text-[12px] text-[var(--m-danger)] hover:bg-[var(--m-danger)]/10"
            >
              {tr("settings.general.clearBrowsingYes")}
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          disabled={browsingDataState === "clearing"}
          onClick={() => setBrowsingDataState("asking")}
          className="rounded-md border border-[var(--m-border)] px-3 py-1 text-[12px] text-[var(--m-text)] transition-colors hover:bg-[var(--m-surface-2)] disabled:opacity-50"
        >
          {browsingDataState === "cleared" ? tr("settings.general.browsingDataCleared") : tr("settings.general.clearBrowsingData")}
        </button>
      )}
    </div>
  );
}
