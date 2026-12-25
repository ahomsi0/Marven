"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { useT } from "@/lib/i18n";
import { useOverlayGuard } from "@/lib/overlays";

const BUTTON = "rounded border px-3 py-1.5 font-mono text-[12px]";
const PLAIN = `${BUTTON} border-[var(--m-border)] bg-[var(--m-surface-2)] text-[var(--m-text)] hover:border-[var(--m-text-faint)]`;
const PRIMARY = `${BUTTON} border-[var(--m-accent)]/50 bg-[var(--m-accent)]/15 text-[var(--m-accent)] hover:bg-[var(--m-accent)]/25`;
const DANGER = `${BUTTON} border-[var(--m-danger)]/50 bg-[var(--m-danger)]/10 text-[var(--m-danger)] hover:bg-[var(--m-danger)]/20`;
const MAX_LISTED = 8;

interface AlertDialogProps {
  title: string;
  children: ReactNode;
  confirm: { label: string; run: () => void; danger?: boolean };
  /** A second way to go on, between Cancel and the main button. */
  other?: { label: string; run: () => void };
  onCancel: () => void;
  /** Start on Cancel, so a stray Enter (the one that sent the message) can't agree. */
  focusCancel?: boolean;
}

/** A question that has to be answered before work is replaced or dropped. */
export function AlertDialog({ title, children, confirm, other, onCancel, focusCancel = false }: AlertDialogProps) {
  const { t } = useT();
  const id = useId();
  const boxRef = useRef<HTMLDivElement>(null);
  const firstRef = useRef<HTMLButtonElement>(null);
  useOverlayGuard();

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    firstRef.current?.focus();
    return () => before?.focus?.();
  }, []);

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
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-body`}
        className="relative z-10 w-full max-w-md rounded-lg border border-[var(--m-border)] bg-[var(--m-surface)] p-4 shadow-xl"
      >
        <h2 id={`${id}-title`} className="text-[13px] font-medium text-[var(--m-text)]">{title}</h2>
        <div id={`${id}-body`} className="mt-2 text-[12px] leading-relaxed text-[var(--m-text-muted)]">{children}</div>
        <div className="mt-4 flex justify-end gap-2">
          <button ref={focusCancel ? firstRef : undefined} type="button" onClick={onCancel} className={`${PLAIN} me-auto`}>{t("common.cancel")}</button>
          {other && <button type="button" onClick={other.run} className={PLAIN}>{other.label}</button>}
          <button ref={focusCancel ? undefined : firstRef} type="button" onClick={confirm.run} className={confirm.danger ? DANGER : PRIMARY}>{confirm.label}</button>
        </div>
      </div>
    </div>
  );
}

/** The files a question is about, the first few by name. */
export function DialogFileList({ paths }: { paths: string[] }) {
  const { t } = useT();
  return (
    <ul className="mt-2 max-h-40 overflow-y-auto font-mono text-[12px] text-[var(--m-text)]">
      {paths.slice(0, MAX_LISTED).map((path) => (
        <li key={path} dir="ltr" className="break-all text-start">{path}</li>
      ))}
      {paths.length > MAX_LISTED && <li>{t("unsaved.more", { n: paths.length - MAX_LISTED })}</li>}
    </ul>
  );
}
