"use client";

import { useState } from "react";
import { useT } from "@/lib/i18n";
import type { BrowserBridge } from "@/lib/inAppBrowser";

// Called by SettingsModal so the "Cleared" state survives switching pages.
export function useBrowsingDataSettings() {
  const [browsingDataState, setBrowsingDataState] = useState<"idle" | "clearing" | "cleared">("idle");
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

  return (
    <div>
      <h3 className="mb-1 text-[13px] font-medium text-[var(--m-text)]">{tr("settings.general.browsingData")}</h3>
      <p className="mb-3 text-[11px] text-[var(--m-text-faint)]">{tr("settings.general.browsingDataHint")}</p>
      <button
        type="button"
        disabled={browsingDataState === "clearing"}
        onClick={async () => {
          setBrowsingDataState("clearing");
          try {
            const ok = await browserBridge.clearBrowsingData();
            setBrowsingDataState(ok ? "cleared" : "idle");
          } catch {
            setBrowsingDataState("idle");
          }
        }}
        className="rounded-md border border-[var(--m-border)] px-3 py-1 text-[11px] text-[var(--m-text)] transition-colors hover:bg-[var(--m-surface-2)] disabled:opacity-50"
      >
        {browsingDataState === "cleared" ? tr("settings.general.browsingDataCleared") : tr("settings.general.clearBrowsingData")}
      </button>
    </div>
  );
}
