"use client";

import { useOverlayGuard } from "@/lib/overlays";

interface DiskConflictModalProps {
  path: string;
  onReloadDisk: () => void;
  onKeepLocal: () => void;
}

export function DiskConflictModal({ path, onReloadDisk, onKeepLocal }: DiskConflictModalProps) {
  useOverlayGuard(); // the in-app browser would draw over it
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
          File changed on disk
        </h2>
        <p className="mt-2 font-mono text-[12px] leading-relaxed text-[var(--m-text-muted)]">
          <code className="rounded bg-[var(--m-surface-2)] px-1 py-0.5 text-[12px]">{path}</code> was
          modified externally while you have unsaved edits in the editor.
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onKeepLocal}
            className="rounded border border-[var(--m-border)] bg-[var(--m-surface-2)] px-3 py-1.5 font-mono text-[12px] text-[var(--m-text)] hover:border-[var(--m-text-faint)]"
          >
            Keep mine
          </button>
          <button
            type="button"
            onClick={onReloadDisk}
            className="rounded border border-[var(--m-accent)]/50 bg-[var(--m-accent)]/15 px-3 py-1.5 font-mono text-[12px] text-[var(--m-accent)] hover:bg-[var(--m-accent)]/25"
          >
            Reload from disk
          </button>
        </div>
      </div>
    </div>
  );
}
