"use client";

import { useState } from "react";
import { useT } from "@/lib/i18n";
import type { BrowserBridge } from "@/lib/inAppBrowser";
import { Group } from "../primitives";
import { dangerButton, plainButton, quietButton } from "../styles";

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
    <Group title={tr("settings.general.browsingData")} hint={tr("settings.general.browsingDataHint")}>
      {browsingDataState === "asking" ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-lg bg-[var(--m-danger)]/10 px-3.5 py-3">
          <span className="min-w-0 flex-1 basis-[220px] text-ui text-[var(--m-text)]">{tr("settings.general.clearBrowsingAsk")}</span>
          <div className="flex gap-2">
            <button type="button" autoFocus onClick={() => setBrowsingDataState("idle")} className={plainButton}>
              {tr("settings.cancel")}
            </button>
            <button type="button" onClick={() => void clear()} className={dangerButton}>
              {tr("settings.general.clearBrowsingYes")}
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          disabled={browsingDataState === "clearing"}
          onClick={() => setBrowsingDataState("asking")}
          className={quietButton}
        >
          {browsingDataState === "cleared" ? tr("settings.general.browsingDataCleared") : tr("settings.general.clearBrowsingData")}
        </button>
      )}
    </Group>
  );
}
