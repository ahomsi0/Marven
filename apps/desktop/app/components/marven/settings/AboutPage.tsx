"use client";

import packageJson from "@/package.json";
import type { UpdateInfo } from "@/hooks/useUpdateStatus";
import { useT } from "@/lib/i18n";
import { updateTimeLeft } from "@/lib/updateTimeLeft";
import { Icon } from "../Icons";
import { MarvenLogo } from "../MarvenLogo";
import { ReportProblemPanel } from "../ReportProblemPanel";
import { AboutLink } from "./AboutLink";
import { Row } from "./primitives";
import { groupTitle, hintClass, mainButton, pageClass, quietButton, rowsClass } from "./styles";

interface AboutPageProps {
  hasElectron: boolean;
  // Workspace included in the exported diagnostics, if any.
  workspaceRoot: string | null;
  update: UpdateInfo;
  onCheckUpdates: () => void;
  onInstallUpdate: () => void;
  // "Report a problem" panel; owned by SettingsModal so a settings request can open it.
  reportOpen: boolean;
  setReportOpen: (open: boolean) => void;
}

export function AboutPage({
  hasElectron,
  workspaceRoot,
  update,
  onCheckUpdates,
  onInstallUpdate,
  reportOpen,
  setReportOpen,
}: AboutPageProps) {
  const { t: tr, i18n } = useT();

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
    <div className={pageClass}>
      <div className="flex items-center gap-4">
        <MarvenLogo size={44} />
        <div className="min-w-0">
          <div className="flex items-baseline gap-2">
            <h3 className={groupTitle}>Marven</h3>
            <span dir="ltr" className="text-ui text-[var(--m-text-muted)]">v{packageJson.version}</span>
          </div>
          <p className={hintClass}>{tr("settings.about.tagline")}</p>
        </div>
      </div>

      <section>
        <div className="flex items-center justify-between gap-4">
          <h3 className={groupTitle}>{tr("settings.about.updates")}</h3>
          {(update.type === "idle" ||
            update.type === "up-to-date" ||
            update.type === "error") && (
            <button type="button" onClick={onCheckUpdates} disabled={!hasElectron} className={quietButton}>
              <Icon name="arrow-clockwise" />
              {tr("settings.about.checkNow")}
            </button>
          )}
        </div>

        {update.type === "idle" && <p className={hintClass}>{tr("settings.about.autoCheck")}</p>}
        {update.type === "checking" && <p className={hintClass}>{tr("settings.about.checking")}</p>}
        {update.type === "up-to-date" && <p className={hintClass}>{tr("settings.about.upToDate")}</p>}
        {update.type === "error" && (
          <p className="mt-0.5 break-words text-ui text-[var(--m-danger)]">{update.message ?? tr("settings.about.failed")}</p>
        )}

        {(update.type === "progress" || update.type === "available") && (
          <div className="mt-2 space-y-2">
            <div className="flex justify-between gap-3 text-ui text-[var(--m-text-muted)]">
              <span>
                {update.type === "available"
                  ? tr("settings.about.starting", { version: update.version })
                  : tr("settings.about.downloading", { version: update.version })}
              </span>
              {update.type === "progress" && (
                <span className="tabular-nums">{update.percent ?? 0}%</span>
              )}
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--m-surface-3)]">
              <div
                className="h-full rounded-full bg-[var(--m-accent)] transition-all duration-300"
                style={{ width: `${update.percent ?? 0}%` }}
              />
            </div>
            {update.type === "progress" && (
              <div className="flex flex-wrap justify-between gap-x-3 text-caption">
                <span className="text-[var(--m-text)]">{updateTimeLeft(update, tr, i18n.language)}</span>
                <span dir="ltr" className="tabular-nums text-[var(--m-text-faint)]">
                  {((update.transferred ?? 0) / 1024 / 1024).toFixed(1)} / {((update.total ?? 0) / 1024 / 1024).toFixed(1)} MB
                  {" · "}
                  {((update.bytesPerSecond ?? 0) / 1024 / 1024).toFixed(1)} MB/s
                </span>
              </div>
            )}
          </div>
        )}

        {update.type === "ready" && (
          <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5">
            <p className="min-w-0 text-ui text-[var(--m-text)]">{tr("settings.about.ready", { version: update.version })}</p>
            <button type="button" onClick={onInstallUpdate} className={mainButton}>{tr("settings.about.restart")}</button>
          </div>
        )}
      </section>

      <div>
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

      <div className={rowsClass}>
        <div>
          <Row label={tr("settings.report.title")} hint={tr("settings.report.hint")}>
            {!reportOpen && (
              <button type="button" onClick={() => setReportOpen(true)} className={quietButton}>{tr("settings.report.open")}</button>
            )}
          </Row>
          {reportOpen && (
            <div className="mt-3.5">
              <ReportProblemPanel onClose={() => setReportOpen(false)} />
            </div>
          )}
        </div>
        <Row label={tr("settings.about.diagnostics")} hint={tr("settings.about.diagnosticsHint")}>
          <button type="button" onClick={handleExportDiagnostics} className={quietButton}>{tr("settings.about.exportJson")}</button>
        </Row>
      </div>

      <p className="text-center text-caption text-[var(--m-text-faint)]">{tr("settings.about.madeBy")}</p>
    </div>
  );
}
