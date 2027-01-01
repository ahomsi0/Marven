"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { useT } from "@/lib/i18n";
import { useOverlayGuard } from "@/lib/overlays";
import { dangerButton, mainButton, quietButton } from "./settings/styles";

/** The box and the shade behind it, the same for every dialog and palette. */
export const DIALOG_BOX =
  "dialog-in relative z-10 w-full rounded-2xl border border-[var(--m-border-subtle)] bg-[var(--m-surface)] shadow-2xl";
export const DIALOG_SHADE = "absolute inset-0 bg-black/50";
export const DIALOG_TITLE = "text-title font-semibold text-[var(--m-text)]";
export const DIALOG_TEXT = "text-row text-[var(--m-text-muted)]";
const MAX_LISTED = 8;

interface AlertDialogProps {
  title: string;
  children: ReactNode;
  confirm: { label: string; run: () => void; danger?: boolean };
  /** A second way to go on, between Cancel and the main button. */
  other?: { label: string; run: () => void };
  onCancel: () => void;
  /** What staying is called, when "Cancel" is not clear enough. */
  cancelLabel?: string;
  /** Start on Cancel, so a stray Enter (the one that sent the message) can't agree. */
  focusCancel?: boolean;
}

/** A question that has to be answered before work is replaced or dropped. */
export function AlertDialog({ title, children, confirm, other, onCancel, cancelLabel, focusCancel = false }: AlertDialogProps) {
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
      <div className={DIALOG_SHADE} aria-hidden />
      <div
        ref={boxRef}
        role="alertdialog"
        aria-modal
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-body`}
        className={`${DIALOG_BOX} max-w-md p-5`}
      >
        <h2 id={`${id}-title`} className={`${DIALOG_TITLE} break-words`}>{title}</h2>
        <div id={`${id}-body`} className={`mt-2 break-words ${DIALOG_TEXT}`}>{children}</div>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button ref={focusCancel ? firstRef : undefined} type="button" onClick={onCancel} className={`${quietButton} ${other ? "me-auto" : ""}`}>{cancelLabel ?? t("common.cancel")}</button>
          {other && <button type="button" onClick={other.run} className={quietButton}>{other.label}</button>}
          <button ref={focusCancel ? undefined : firstRef} type="button" onClick={confirm.run} className={confirm.danger ? dangerButton : mainButton}>{confirm.label}</button>
        </div>
      </div>
    </div>
  );
}

/** The files a question is about, the first few by name. */
export function DialogFileList({ paths }: { paths: string[] }) {
  const { t } = useT();
  return (
    <ul className="mt-2 max-h-40 overflow-y-auto font-mono text-caption text-[var(--m-text)]">
      {paths.slice(0, MAX_LISTED).map((path) => (
        <li key={path} dir="ltr" className="break-all text-start">{path}</li>
      ))}
      {paths.length > MAX_LISTED && <li>{t("unsaved.more", { n: paths.length - MAX_LISTED })}</li>}
    </ul>
  );
}
