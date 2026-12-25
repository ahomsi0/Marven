"use client";

import { useEffect, useState } from "react";
import { useT } from "@/lib/i18n";
import type { SettingsElectron, StoredSettings } from "../types";

interface UseIndexingSettingsOptions {
  electron: SettingsElectron | null;
  // Currently-open workspace root, if any. Reindex now / Clear index need it.
  workspaceRoot: string | null;
  saveBackendSettings: (patch: Record<string, unknown>) => Promise<void>;
}

// Called by SettingsModal, which fills it from the stored settings (see
// applySettings); the status is polled for as long as Settings is open.
export function useIndexingSettings({ electron, workspaceRoot, saveBackendSettings }: UseIndexingSettingsOptions) {
  const [codebaseIndexEnabled, setCodebaseIndexEnabled] = useState<boolean>(true);
  const [indexExcludePatterns, setIndexExcludePatterns] = useState<string>("");
  const [indexStatus, setIndexStatus] = useState<{
    running: boolean;
    stats: { fileCount: number; chunkCount: number; dbSizeBytes: number } | null;
  }>({ running: false, stats: null });

  useEffect(() => {
    if (!electron) return;
    // Codebase indexing status — poll /api/index/status every 2s while the
    // modal is open. The indexer runs in the Next.js server (not Electron
    // main), so we just hit the route directly.
    let cancelled = false;
    const refreshIndex = async () => {
      try {
        const qs = workspaceRoot
          ? `?workspaceRoot=${encodeURIComponent(workspaceRoot)}`
          : "";
        const r = await fetch(`/api/index/status${qs}`);
        if (!r.ok) return;
        const s = await r.json();
        if (cancelled) return;
        setIndexStatus({ running: !!s.running, stats: s.stats ?? null });
      } catch {
        /* ignore */
      }
    };
    refreshIndex();
    const idxTimer = setInterval(refreshIndex, 2000);
    return () => {
      cancelled = true;
      clearInterval(idxTimer);
    };
  }, [workspaceRoot]);

  function applySettings(s: StoredSettings) {
    if (typeof s.indexExcludePatterns === "string") {
      setIndexExcludePatterns(s.indexExcludePatterns);
      fetch("/api/index/set-options", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ excludePatterns: s.indexExcludePatterns.split(/\r?\n/).filter(Boolean) }),
      }).catch(() => {});
    }
    if (typeof s.codebaseIndexEnabled === "boolean") {
      setCodebaseIndexEnabled(s.codebaseIndexEnabled);
    }
  }

  return {
    applySettings,
    electron,
    workspaceRoot,
    saveBackendSettings,
    codebaseIndexEnabled,
    setCodebaseIndexEnabled,
    indexExcludePatterns,
    setIndexExcludePatterns,
    indexStatus,
    setIndexStatus,
  };
}

export type IndexingSettings = ReturnType<typeof useIndexingSettings>;

export function IndexingSection({ settings }: { settings: IndexingSettings }) {
  const { t: tr } = useT();
  const {
    electron,
    workspaceRoot,
    saveBackendSettings,
    codebaseIndexEnabled,
    setCodebaseIndexEnabled,
    indexExcludePatterns,
    setIndexExcludePatterns,
    indexStatus,
    setIndexStatus,
  } = settings;

  return (
    <div
      className="rounded-lg border border-[var(--m-border-subtle)] bg-[var(--m-surface)] p-4"
      data-testid="setting-codebase-indexing"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h3 className="text-[13px] font-medium text-[var(--m-text)]">
            {tr("settings.general.indexing")}
          </h3>
          <p className="mt-0.5 text-[12px] text-[var(--m-text-faint)]">
            {tr("settings.general.indexingHint")}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-label={tr("settings.general.indexing")}
          aria-checked={codebaseIndexEnabled}
          onClick={async () => {
            const next = !codebaseIndexEnabled;
            setCodebaseIndexEnabled(next);
            if (electron) {
              await electron.saveSettings({
                codebaseIndexEnabled: next,
              });
              // Mirror the toggle into the server-side indexer state.
              try {
                await fetch("/api/index/set-enabled", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ enabled: next }),
                });
              } catch {
                /* non-fatal — the route will catch up next request */
              }
              window.dispatchEvent(
                new CustomEvent("marven:settings-changed"),
              );
            }
          }}
          className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
            codebaseIndexEnabled ? "bg-[var(--m-accent)]" : "bg-[var(--m-border)]"
          }`}
        >
          <span
            className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
              codebaseIndexEnabled ? "translate-x-5 rtl:-translate-x-5" : "translate-x-1 rtl:-translate-x-1"
            }`}
          />
        </button>
      </div>
      <div className="mt-3 text-[12px] text-[var(--m-text-faint)]">
        {tr("settings.general.indexStatus")}{" "}
        {indexStatus.running
          ? tr("settings.general.indexRunning")
          : indexStatus.stats
            ? tr("settings.general.indexReady")
            : tr("settings.general.indexIdle")}
        {indexStatus.stats && (
          <>
            {" · "}
            {tr("settings.general.indexStats", {
              files: indexStatus.stats.fileCount,
              chunks: indexStatus.stats.chunkCount,
              mb: (indexStatus.stats.dbSizeBytes / 1_000_000).toFixed(1),
            })}
          </>
        )}
      </div>
      <div className="mt-3">
        <label className="mb-1 block text-[12px] text-[var(--m-text-muted)]" htmlFor="index-exclude-patterns">
          {tr("settings.general.exclusions")}
        </label>
        <textarea
          id="index-exclude-patterns"
          value={indexExcludePatterns}
          onChange={(e) => setIndexExcludePatterns(e.target.value)}
          onBlur={async () => {
            const patterns = indexExcludePatterns.split(/\r?\n/).map((p) => p.trim()).filter(Boolean);
            await saveBackendSettings({ indexExcludePatterns: patterns.join("\n") });
            await fetch("/api/index/set-options", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ excludePatterns: patterns }),
            }).catch(() => {});
          }}
          rows={3}
          placeholder={"coverage/\n*.generated.*\nlocal-notes/"}
          className="w-full resize-none rounded-md border border-[var(--m-border)] bg-[var(--m-surface-2)] px-3 py-2 font-mono text-[12px] text-[var(--m-text)] outline-none placeholder:text-[var(--m-text-faint)] focus:border-[var(--m-accent)]/60"
        />
        <p className="mt-1 text-[12px] text-[var(--m-text-faint)]">{tr("settings.general.exclusionsHint")}</p>
      </div>
      <div className="mt-2 flex gap-2">
        <button
          type="button"
          className="rounded border border-[var(--m-border-subtle)] px-2 py-1 text-[12px] text-[var(--m-text)] hover:bg-[var(--m-surface-raised)] disabled:opacity-50"
          disabled={!workspaceRoot}
          onClick={() => {
            if (!workspaceRoot) return;
            fetch("/api/index/run-full", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ workspaceRoot, stream: false }),
            }).catch(() => {});
          }}
        >
          {tr("settings.general.reindex")}
        </button>
        <button
          type="button"
          className="rounded border border-[var(--m-border-subtle)] px-2 py-1 text-[12px] text-[var(--m-text)] hover:bg-[var(--m-surface-raised)] disabled:opacity-50"
          disabled={!workspaceRoot}
          onClick={async () => {
            if (!workspaceRoot) return;
            await fetch("/api/index/clear", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ workspaceRoot }),
            });
            const r = await fetch(
              `/api/index/status?workspaceRoot=${encodeURIComponent(workspaceRoot)}`,
            );
            const s = r.ok ? await r.json() : null;
            setIndexStatus({
              running: !!s?.running,
              stats: s?.stats ?? null,
            });
          }}
        >
          {tr("settings.general.clearIndex")}
        </button>
      </div>
    </div>
  );
}
