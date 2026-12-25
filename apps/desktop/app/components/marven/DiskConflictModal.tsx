"use client";

import { Trans } from "react-i18next";
import { useT } from "@/lib/i18n";
import { useOverlayGuard } from "@/lib/overlays";

interface DiskConflictModalProps {
  path: string;
  onReloadDisk: () => void;
  onKeepLocal: () => void;
}

export function DiskConflictModal({ path, onReloadDisk, onKeepLocal }: DiskConflictModalProps) {
  useOverlayGuard(); // the in-app browser would draw over it
  const { t } = useT();
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/50" aria-hidden />
      <div
        role="dialog"
        aria-modal
        aria-labelledby="disk-conflict-title"
        className="relative z-10 w-full max-w-md rounded-lg border border-[var(--m-border)] bg-[var(--m-surface)] p-4 shadow-xl"
      >
        <h2 id="disk-conflict-title" className="font-mono text-[13px] text-[var(--m-text)]">
          {t("panels.diskConflict.title")}
        </h2>
        <p className="mt-2 font-mono text-[12px] leading-relaxed text-[var(--m-text-muted)]">
          <Trans
            t={t}
            i18nKey="panels.diskConflict.body"
            components={{ code: <code dir="ltr" className="rounded bg-[var(--m-surface-2)] px-1 py-0.5 text-[12px]">{path}</code> }}
          />
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onKeepLocal}
            className="rounded border border-[var(--m-border)] bg-[var(--m-surface-2)] px-3 py-1.5 font-mono text-[12px] text-[var(--m-text)] hover:border-[var(--m-text-faint)]"
          >
            {t("panels.diskConflict.keep")}
          </button>
          <button
            type="button"
            onClick={onReloadDisk}
            className="rounded border border-[var(--m-accent)]/50 bg-[var(--m-accent)]/15 px-3 py-1.5 font-mono text-[12px] text-[var(--m-accent)] hover:bg-[var(--m-accent)]/25"
          >
            {t("panels.diskConflict.reload")}
          </button>
        </div>
      </div>
    </div>
  );
}
