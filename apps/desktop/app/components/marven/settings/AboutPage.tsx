"use client";

import packageJson from "@/package.json";
import { useT } from "@/lib/i18n";
import { MarvenLogo } from "../MarvenLogo";
import { ReportProblemPanel } from "../ReportProblemPanel";
import { AboutLink } from "./AboutLink";

export type UpdateStatus =
  | "idle"
  | "checking"
  | "up-to-date"
  | "available"
  | "progress"
  | "ready"
  | "error";

export interface UpdateInfo {
  version?: string;
  percent?: number;
  transferred?: number;
  total?: number;
  bytesPerSecond?: number;
  message?: string;
}

interface AboutPageProps {
  hasElectron: boolean;
  // Workspace included in the exported diagnostics, if any.
  workspaceRoot: string | null;
  updateStatus: UpdateStatus;
  updateInfo: UpdateInfo | null;
  onCheckUpdates: () => void;
  onInstallUpdate: () => void;
  // "Report a problem" panel; owned by SettingsModal so a settings request can open it.
  reportOpen: boolean;
  setReportOpen: (open: boolean) => void;
}

export function AboutPage({
  hasElectron,
  workspaceRoot,
  updateStatus,
  updateInfo,
  onCheckUpdates,
  onInstallUpdate,
  reportOpen,
  setReportOpen,
}: AboutPageProps) {
  const { t: tr } = useT();

  async function handleExportDiagnostics() {
    try {
      const qs = workspaceRoot ? `?workspaceRoot=${encodeURIComponent(workspaceRoot)}` : "";
      const res = await fetch(`/api/diagnostics${qs}`);
      if (!res.ok) throw new Error(`Diagnostics request failed (${res.status})`);
      const blob = new Blob([JSON.stringify(await res.json(), null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `marven-diagnostics-${new Date().toISOString().slice(0, 10)}.json`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      console.warn("[Marven] Could not export diagnostics:", err);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-4 rounded-xl border border-[var(--m-border-subtle)] bg-gradient-to-br from-[rgba(209,154,102,0.04)] to-transparent px-5 py-4">
        <MarvenLogo size={44} />
        <div className="flex-1 min-w-0">
          <div className="flex items-baseline gap-2">
            <h2 className="text-[18px] font-semibold tracking-tight text-[var(--m-text)]">
              Marven
            </h2>
            <span className="rounded-sm border border-[var(--m-accent)]/30 bg-[var(--m-accent)]/10 px-2 py-0.5 font-mono text-[12px] text-[var(--m-accent)]">
              v{packageJson.version}
            </span>
          </div>
          <p className="mt-0.5 text-[12px] text-[var(--m-text-muted)]">
            {tr("settings.about.tagline")}
          </p>
        </div>
      </div>

      <div className="rounded-xl border border-[var(--m-border-subtle)] bg-[var(--m-surface)] px-5 py-4">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <svg
              className="h-3.5 w-3.5 text-[var(--m-accent)]"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={1.8}
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M3 12a9 9 0 0115.91-5.79M21 12a9 9 0 01-15.91 5.79M3 7v5h5M21 17v-5h-5"
              />
            </svg>
            <span className="text-[12px] font-medium text-[var(--m-text)]">
              {tr("settings.about.updates")}
            </span>
          </div>
          {(updateStatus === "idle" ||
            updateStatus === "up-to-date" ||
            updateStatus === "error") && (
            <button
              type="button"
              onClick={onCheckUpdates}
              disabled={!hasElectron}
              className="rounded-md border border-[var(--m-accent)]/25 bg-[var(--m-accent)]/8 px-3 py-1 text-[12px] text-[var(--m-accent)] transition-colors hover:bg-[var(--m-accent)]/15 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {tr("settings.about.checkNow")}
            </button>
          )}
        </div>

        {updateStatus === "idle" && (
          <p className="text-[12px] text-[var(--m-text-muted)]">
            {tr("settings.about.autoCheck")}
          </p>
        )}
        {updateStatus === "checking" && (
          <p className="text-[12px] text-[var(--m-text-muted)]">
            {tr("settings.about.checking")}
          </p>
        )}
        {updateStatus === "up-to-date" && (
          <p className="text-[12px] text-[var(--m-text-muted)]">
            {tr("settings.about.upToDate")}
          </p>
        )}
        {updateStatus === "error" && (
          <p className="text-[12px] text-[var(--m-danger)] break-all">
            {updateInfo?.message ?? tr("settings.about.failed")}
          </p>
        )}

        {(updateStatus === "progress" || updateStatus === "available") && (
          <div className="space-y-2">
            <div className="flex justify-between text-[12px] text-[var(--m-text-muted)]">
              <span>
                {updateStatus === "available"
                  ? tr("settings.about.starting", { version: updateInfo?.version })
                  : tr("settings.about.downloading", { version: updateInfo?.version })}
              </span>
              {updateStatus === "progress" && (
                <span className="font-mono">
                  {updateInfo?.percent ?? 0}%
                </span>
              )}
            </div>
            <div className="h-1 w-full overflow-hidden rounded-full bg-[var(--m-surface-2)]">
              <div
                className="h-full rounded-full bg-[var(--m-accent)] transition-all duration-300"
                style={{ width: `${updateInfo?.percent ?? 0}%` }}
              />
            </div>
            {updateStatus === "progress" &&
              updateInfo?.bytesPerSecond && (
                <div className="flex justify-between font-mono text-[12px] text-[var(--m-text-faint)]">
                  <span>
                    {((updateInfo.transferred ?? 0) / 1024 / 1024).toFixed(
                      1
                    )}{" "}
                    /{" "}
                    {((updateInfo.total ?? 0) / 1024 / 1024).toFixed(1)}{" "}
                    MB
                  </span>
                  <span>
                    {(updateInfo.bytesPerSecond / 1024 / 1024).toFixed(1)}{" "}
                    MB/s
                  </span>
                </div>
              )}
          </div>
        )}

        {updateStatus === "ready" && (
          <div className="space-y-2">
            <p className="text-[12px] text-[var(--m-accent)]">
              {tr("settings.about.ready", { version: updateInfo?.version })}
            </p>
            <button
              type="button"
              onClick={onInstallUpdate}
              className="w-full rounded-md border border-[var(--m-accent)]/30 bg-[var(--m-accent)]/10 py-1.5 text-[12px] text-[var(--m-accent)] transition-all hover:bg-[var(--m-accent)]/20"
            >
              {tr("settings.about.restart")}
            </button>
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <AboutLink
          label={tr("settings.about.releaseNotes")}
          hint={tr("settings.about.changelog")}
          href="https://github.com/ahomsi0/Marven/releases"
        />
        <AboutLink
          label={tr("settings.about.sourceCode")}
          hint="github.com/ahomsi0/Marven"
          href="https://github.com/ahomsi0/Marven"
        />
      </div>

      <div className="rounded-xl border border-[var(--m-border-subtle)] bg-[var(--m-surface)] px-5 py-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-[12px] font-medium text-[var(--m-text)]">{tr("settings.report.title")}</p>
            <p className="mt-1 text-[12px] text-[var(--m-text-faint)]">{tr("settings.report.hint")}</p>
          </div>
          {!reportOpen && (
            <button
              type="button"
              onClick={() => setReportOpen(true)}
              className="shrink-0 rounded-md border border-[var(--m-border)] px-3 py-1.5 text-[12px] text-[var(--m-text-muted)] hover:bg-[var(--m-surface-2)] hover:text-[var(--m-text)]"
            >
              {tr("settings.report.open")}
            </button>
          )}
        </div>
        {reportOpen && (
          <div className="mt-3 border-t border-[var(--m-border-subtle)] pt-3">
            <ReportProblemPanel onClose={() => setReportOpen(false)} />
          </div>
        )}
      </div>

      <div className="rounded-xl border border-[var(--m-border-subtle)] bg-[var(--m-surface)] px-5 py-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-[12px] font-medium text-[var(--m-text)]">{tr("settings.about.diagnostics")}</p>
            <p className="mt-1 text-[12px] text-[var(--m-text-faint)]">{tr("settings.about.diagnosticsHint")}</p>
          </div>
          <button type="button" onClick={handleExportDiagnostics} className="shrink-0 rounded-md border border-[var(--m-border)] px-3 py-1.5 text-[12px] text-[var(--m-text-muted)] hover:bg-[var(--m-surface-2)] hover:text-[var(--m-text)]">
            {tr("settings.about.exportJson")}
          </button>
        </div>
      </div>

      <p className="pt-1 text-center text-[12px] text-[var(--m-text-faint)]">
        {tr("settings.about.madeBy")}
      </p>
    </div>
  );
}
