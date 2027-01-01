"use client";

import type { ReactNode } from "react";
import { useT } from "@/lib/i18n";
import { groupTitle, hintClass, rowTitle } from "./styles";

/** `t` for keys built from ids, which the typed `t` can't check. */
export function useTr() {
  const { t, i18n } = useT();
  return { tr: t as unknown as (key: string, opts?: Record<string, unknown>) => string, exists: (key: string) => i18n.exists(key) };
}

/** A titled part of a Settings page. */
export function Group({ title, hint, children }: { title: string; hint?: string; children?: ReactNode }) {
  return (
    <section>
      <h3 className={groupTitle}>{title}</h3>
      {hint && <p className={hintClass}>{hint}</p>}
      {/* A container, so a page lays itself out by its own width and not the window's. */}
      {children && <div className="@container mt-3.5">{children}</div>}
    </section>
  );
}

/** A label (with optional hint) on one side and its control on the other; the control goes below when there's no room. */
export function Row({ id, label, hint, children }: { id?: string; label: string; hint?: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2.5">
      <div className="min-w-0 flex-1 basis-[180px]">
        <div id={id} className={rowTitle}>{label}</div>
        {hint && <p className={hintClass}>{hint}</p>}
      </div>
      {children && <div className="flex shrink-0 items-center gap-2">{children}</div>}
    </div>
  );
}

/** On or off. Named by `label`, or by the element with the id `labelledBy`. */
export function Switch({
  label,
  labelledBy,
  checked,
  disabled,
  onChange,
}: {
  label?: string;
  labelledBy?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-labelledby={labelledBy}
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      // The area to press is taller than the switch.
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors before:absolute before:-inset-1 before:content-[''] disabled:cursor-not-allowed ${
        checked ? "bg-[var(--m-accent)]" : "bg-[var(--m-border)] enabled:hover:bg-[var(--m-text-faint)]"
      }`}
    >
      <span
        className={`inline-block h-4 w-4 rounded-full shadow-sm transition ${
          checked ? "translate-x-[18px] bg-[var(--m-bg)] rtl:-translate-x-[18px]" : "translate-x-0.5 bg-white rtl:-translate-x-0.5"
        }`}
      />
    </button>
  );
}

/** The dot before a choice in a list. */
export function RadioDot({ active }: { active: boolean }) {
  return (
    <span
      aria-hidden
      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors ${
        active ? "border-[var(--m-accent)] bg-[var(--m-accent)]" : "border-[var(--m-text-faint)]"
      }`}
    >
      {active && <span className="h-1.5 w-1.5 rounded-full bg-[var(--m-bg)]" />}
    </span>
  );
}
