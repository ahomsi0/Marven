"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useT } from "@/lib/i18n";
import { startIndexing } from "@/lib/workspaceFolder";
import type { SettingsElectron, StoredSettings } from "../types";

interface IndexStatus {
  running: boolean;
  stats: { fileCount: number; chunkCount: number; dbSizeBytes: number } | null;
  progress: { filesDone: number; filesTotal: number } | null;
  /** Why the last run stopped, until the next one starts. */
  lastError: string | null;
  /** It stopped because the embedding model isn't downloaded; Reindex now does that. */
  modelMissing: boolean;
}

const NOT_INDEXED: IndexStatus = { running: false, stats: null, progress: null, lastError: null, modelMissing: false };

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
  const [indexStatus, setIndexStatus] = useState<IndexStatus>(NOT_INDEXED);

  const refresh = useCallback(async (isCurrent: () => boolean = () => true) => {
    try {
      const r = await fetch(`/api/index/status${workspaceRoot ? `?workspaceRoot=${encodeURIComponent(workspaceRoot)}` : ""}`);
      if (!r.ok) return;
      const s = await r.json();
      if (isCurrent()) setIndexStatus({ running: !!s.running, stats: s.stats ?? null, progress: s.progress ?? null, lastError: s.lastError ?? null, modelMissing: !!s.modelMissing });
    } catch {
      /* the next poll tries again */
    }
  }, [workspaceRoot]);

  // The indexer runs in the Next.js server (not Electron main), so its status
  // is asked for every 2s while Settings is open.
  useEffect(() => {
    let cancelled = false;
    const poll = () => void refresh(() => !cancelled);
    setIndexStatus(NOT_INDEXED);
    poll();
    const timer = setInterval(poll, 2000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [refresh]);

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
    refresh,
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
    refresh,
  } = settings;
  const { running, stats, progress, lastError, modelMissing } = indexStatus;
  // Between the click and the first status that shows the run.
  const [starting, setStarting] = useState(false);
  const [notStarted, setNotStarted] = useState(false);
  // Exclusions still being saved: a run started now must already use them.
  const savingExclusions = useRef<Promise<unknown>>(Promise.resolve());

  async function reindex() {
    if (!workspaceRoot) return;
    setStarting(true);
    setNotStarted(false);
    await savingExclusions.current.catch(() => {});
    const started = await startIndexing(workspaceRoot).catch(() => false);
    setNotStarted(!started);
    await refresh();
    setStarting(false);
  }

  async function saveExclusions() {
    const patterns = indexExcludePatterns.split(/\r?\n/).map((p) => p.trim()).filter(Boolean);
    await saveBackendSettings({ indexExcludePatterns: patterns.join("\n") });
    await fetch("/api/index/set-options", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ excludePatterns: patterns }),
    }).catch(() => {});
  }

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
        {!workspaceRoot ? tr("settings.general.indexNoFolder") : (
          <>
            <span title={workspaceRoot}>{tr("settings.general.indexFolder", { name: workspaceRoot.split(/[\\/]/).filter(Boolean).pop() ?? workspaceRoot })}</span>
            {" · "}
            {starting || running
              ? progress?.filesTotal
                ? tr("settings.general.indexProgress", { done: progress.filesDone, total: progress.filesTotal })
                : tr("settings.general.indexRunning")
              : stats?.fileCount
                ? tr("settings.general.indexReady")
                : tr("settings.general.indexNone")}
            {!!stats?.fileCount && (
              <>
                {" · "}
                {tr("settings.general.indexStats", {
                  files: stats.fileCount,
                  chunks: stats.chunkCount,
                  mb: (stats.dbSizeBytes / 1_000_000).toFixed(1),
                })}
              </>
            )}
          </>
        )}
      </div>
      {!starting && !running && modelMissing && (
        <p className="mt-1 text-[12px] text-[var(--m-text-muted)]">
          {tr("settings.general.indexModelMissing", { button: tr("settings.general.reindex") })}
        </p>
      )}
      {!starting && !running && !modelMissing && (notStarted || lastError) && (
        <p role="alert" className="mt-1 text-[12px] text-[var(--m-danger)]">
          {lastError ? tr("settings.general.indexFailed", { reason: lastError }) : tr("settings.general.indexNotStarted")}
        </p>
      )}
      <div className="mt-3">
        <label className="mb-1 block text-[12px] text-[var(--m-text-muted)]" htmlFor="index-exclude-patterns">
          {tr("settings.general.exclusions")}
        </label>
        <textarea
          id="index-exclude-patterns"
          value={indexExcludePatterns}
          onChange={(e) => setIndexExcludePatterns(e.target.value)}
          onBlur={() => { savingExclusions.current = saveExclusions(); }}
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
          disabled={!workspaceRoot || !codebaseIndexEnabled || starting || running}
          onClick={() => void reindex()}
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
            await refresh();
          }}
        >
          {tr("settings.general.clearIndex")}
        </button>
      </div>
    </div>
  );
}
