"use client";

import { useEffect, useState, type ReactNode } from "react";
import i18n, { useT } from "@/lib/i18n";
import { showNotice } from "@/lib/notices";
import { useOverlayGuard } from "@/lib/overlays";
import {
  OPEN_SETTINGS_EVENT,
  REPORT_PROBLEM_EVENT,
  clearPendingSettingsRequest,
  isSettingsMounted,
  openSettingsPage,
  type SettingsRequest,
} from "@/lib/settingsNav";
import { DIALOG_BOX, DIALOG_SHADE, DIALOG_TITLE } from "./AlertDialog";
import { IconButton } from "./IconButton";
import { MemoryToast } from "./MemoryToast";
import { NoticeToast } from "./NoticeToast";
import { ReportProblemPanel } from "./ReportProblemPanel";
import { MemoryManager } from "./MemoryManager";

interface SettingsProblemBridge {
  takeSettingsProblem?: () => Promise<"restored" | "reset" | "unreadable" | "write-failed" | null>;
  onSettingsProblem?: (cb: () => void) => () => void;
}

// How long to wait for a Settings view to mount and claim a request before
// showing the panel standalone.
const CLAIM_WAIT_MS = 150;

/**
 * App-wide panels driven by window events, mounted once from app/page.tsx:
 *  - the "Remembered" toast (marven:memory-saved)
 *  - marven:report-problem → Settings → About with "Report a problem" open
 *  - marven:open-settings  → a Settings page (e.g. Memory, from the toast)
 * When no Settings view is open to handle a request, the requested panel is
 * shown as a standalone dialog. See lib/settingsNav.ts.
 */
export function GlobalPanels() {
  const [fallback, setFallback] = useState<SettingsRequest | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onReportProblem = () => openSettingsPage({ page: "about", reportProblem: true });
    const onOpenSettings = (e: Event) => {
      const request = (e as CustomEvent<SettingsRequest>).detail;
      if (!request) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        if (isSettingsMounted()) return;
        clearPendingSettingsRequest();
        if (request.page === "memory" || request.reportProblem) setFallback(request);
      }, CLAIM_WAIT_MS);
    };
    window.addEventListener(REPORT_PROBLEM_EVENT, onReportProblem);
    window.addEventListener(OPEN_SETTINGS_EVENT, onOpenSettings);
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener(REPORT_PROBLEM_EVENT, onReportProblem);
      window.removeEventListener(OPEN_SETTINGS_EVENT, onOpenSettings);
    };
  }, []);

  // The settings file was damaged at startup, or a save of it failed.
  useEffect(() => {
    const electron = (window as typeof window & { marvenElectron?: SettingsProblemBridge }).marvenElectron;
    if (!electron?.takeSettingsProblem) return;
    const check = () => {
      electron.takeSettingsProblem?.().then((problem) => {
        if (problem) showNotice({ tone: "error", text: i18n.t(`settingsProblem.${problem}`) });
      }).catch(() => {});
    };
    check();
    return electron.onSettingsProblem?.(check);
  }, []);

  return (
    <>
      <MemoryToast />
      <NoticeToast />
      {fallback && <FallbackDialog request={fallback} onClose={() => setFallback(null)} />}
    </>
  );
}

function FallbackDialog({ request, onClose }: { request: SettingsRequest; onClose: () => void }) {
  const { t: tr } = useT();
  useOverlayGuard(true);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  let title: string;
  let body: ReactNode;
  if (request.page === "memory") {
    title = tr("settings.pages.memory.title");
    body = <MemoryManager workspaceRoot={request.workspaceRoot ?? null} />;
  } else {
    title = tr("settings.report.title");
    body = <ReportProblemPanel onClose={onClose} />;
  }

  return (
    <div className="fixed inset-0 z-50 flex" role="dialog" aria-modal="true" aria-label={title}>
      <div className={DIALOG_SHADE} onClick={onClose} />
      <div className={`${DIALOG_BOX} m-auto flex max-h-[90vh] max-w-[min(600px,94vw)] flex-col overflow-hidden`}>
        <div className="flex shrink-0 items-center justify-between gap-3 pb-2 pe-3.5 ps-5 pt-4">
          <h2 className={DIALOG_TITLE}>{title}</h2>
          <IconButton icon="x" label={tr("settings.close")} onClick={onClose} />
        </div>
        <div className="min-h-0 overflow-y-auto px-5 pb-5">
          {request.page === "about" && (
            <p className="mb-3 text-row text-[var(--m-text-muted)]">{tr("settings.report.hint")}</p>
          )}
          {body}
        </div>
      </div>
    </div>
  );
}
