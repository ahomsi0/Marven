"use client";

import { useEffect, useRef } from "react";
import { useT } from "@/lib/i18n";
import { useOverlayGuard } from "@/lib/overlays";

const MAX_LISTED = 8;

interface UnsavedChangesModalProps {
  paths: string[];
  onSave: () => void;
  onDiscard: () => void;
  onCancel: () => void;
}

/** Asks what to do with edits that aren't on disk before a tab or folder closes. */
export function UnsavedChangesModal({ paths, onSave, onDiscard, onCancel }: UnsavedChangesModalProps) {
  const { t } = useT();
  const boxRef = useRef<HTMLDivElement>(null);
  const saveRef = useRef<HTMLButtonElement>(null);
  useOverlayGuard();

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    saveRef.current?.focus();
    return () => before?.focus?.();
  }, []);

  const button = "rounded border px-3 py-1.5 font-mono text-[11px]";
  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center p-4"
      onKeyDown={(e) => {
        // Nothing typed here may reach the editor's shortcuts behind it, or the
        // menu's (⌘W would close the window).
        e.stopPropagation();
        if (e.metaKey || e.ctrlKey) e.preventDefault();
        if (e.key === "Escape") onCancel();
        if (e.key !== "Tab") return;
        const buttons = [...(boxRef.current?.querySelectorAll("button") ?? [])];
        const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
        e.preventDefault();
        buttons[(at + (e.shiftKey ? -1 : 1) + buttons.length) % buttons.length]?.focus();
      }}
    >
      <div className="absolute inset-0 bg-black/50" aria-hidden />
      <div
        ref={boxRef}
        role="alertdialog"
        aria-modal
        aria-labelledby="unsaved-changes-title"
        aria-describedby="unsaved-changes-body"
        className="relative z-10 w-full max-w-md rounded-lg border border-[var(--m-border)] bg-[var(--m-surface)] p-4 shadow-xl"
      >
        <h2 id="unsaved-changes-title" className="text-[13px] font-medium text-[var(--m-text)]">
          {t("unsaved.title")}
        </h2>
        <div id="unsaved-changes-body" className="mt-2 text-[12px] leading-relaxed text-[var(--m-text-muted)]">
          <p>{t("unsaved.body")}</p>
          <ul className="mt-2 max-h-40 overflow-y-auto font-mono text-[11px] text-[var(--m-text)]">
            {paths.slice(0, MAX_LISTED).map((path) => (
              <li key={path} dir="ltr" className="break-all text-start">{path}</li>
            ))}
            {paths.length > MAX_LISTED && <li>{t("unsaved.more", { n: paths.length - MAX_LISTED })}</li>}
          </ul>
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className={`${button} me-auto border-[var(--m-border)] bg-[var(--m-surface-2)] text-[var(--m-text)] hover:border-[var(--m-text-faint)]`}>
            {t("common.cancel")}
          </button>
          <button type="button" onClick={onDiscard} className={`${button} border-[var(--m-border)] bg-[var(--m-surface-2)] text-[var(--m-text)] hover:border-[var(--m-text-faint)]`}>
            {t("unsaved.discard")}
          </button>
          <button ref={saveRef} type="button" onClick={onSave} className={`${button} border-[#d19a66]/50 bg-[#d19a66]/15 text-[#d19a66] hover:bg-[#d19a66]/25`}>
            {t("common.save")}
          </button>
        </div>
      </div>
    </div>
  );
}
