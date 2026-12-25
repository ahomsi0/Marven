"use client";

import { useT } from "@/lib/i18n";
import { useOverlayGuard } from "@/lib/overlays";

interface FolderPathDialogProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
}

/** Asks for a folder path to open as the workspace (when there's no native folder picker). */
export function FolderPathDialog({ value, onChange, onSubmit, onCancel }: FolderPathDialogProps) {
  useOverlayGuard();
  const { t } = useT();
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60">
      <div role="dialog" aria-modal="true" aria-labelledby="folder-path-label" className="w-[480px] max-w-[calc(100vw-2rem)] rounded-lg border border-[var(--m-border)] bg-[var(--m-surface)] p-4 shadow-2xl">
        <p id="folder-path-label" className="mb-3 text-[12px] text-[var(--m-text-muted)]">{t("panels.folderPath.prompt")}</p>
        <input
          autoFocus
          type="text"
          dir="ltr"
          aria-labelledby="folder-path-label"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") onSubmit();
            if (e.key === "Escape") onCancel();
          }}
          placeholder="/Users/you/my-project"
          className="w-full rounded-md border border-[var(--m-border)] bg-[var(--m-surface-2)] px-3 py-2 font-mono text-[12px] text-[var(--m-text)] outline-none focus:border-[var(--m-accent)]/50"
        />
        <div className="mt-3 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-md border border-[var(--m-border)] px-3 py-1.5 text-[12px] text-[var(--m-text-faint)] hover:text-[var(--m-text-muted)]"
          >
            {t("common.cancel")}
          </button>
          <button
            type="button"
            onClick={onSubmit}
            className="rounded-md bg-[var(--m-accent)]/10 border border-[var(--m-accent)]/30 px-3 py-1.5 text-[12px] text-[var(--m-accent)] hover:bg-[var(--m-accent)]/20"
          >
            {t("panels.folderPath.open")}
          </button>
        </div>
      </div>
    </div>
  );
}
