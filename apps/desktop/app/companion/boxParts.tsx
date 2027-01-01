"use client";

// The pieces the views in Mini Me's box share.

import type { ReactNode } from "react";
import { Icon, type IconName } from "@/app/components/marven/Icons";
import { IconButton } from "@/app/components/marven/IconButton";
import { useT } from "@/lib/i18n";

const button =
  "inline-flex h-[30px] shrink-0 items-center justify-center rounded-md px-3 text-ui font-medium transition active:scale-[0.97] disabled:pointer-events-none disabled:opacity-40";
export const mainButton = `${button} bg-[var(--m-accent)] text-[var(--m-bg)] hover:opacity-90`;
export const secondButton = `${button} bg-[var(--m-surface-2)] text-[var(--m-text)] hover:bg-[var(--m-surface-3)]`;
/** A second button on a card. */
export const cardButton = `${button} bg-[var(--m-surface-3)] text-[var(--m-text)] hover:opacity-80`;
export const chip =
  "inline-flex h-[30px] shrink-0 items-center gap-1.5 rounded-full bg-[var(--m-surface-2)] px-2.5 text-ui text-[var(--m-text-muted)] transition hover:bg-[var(--m-surface-3)] hover:text-[var(--m-text)] active:scale-[0.97] aria-expanded:bg-[var(--m-surface-3)] aria-expanded:text-[var(--m-text)]";

/** What he is doing, with the way to his settings and out. */
export function BoxHeader({ label, working, onSettings, onClose }: { label: string; working?: boolean; onSettings: () => void; onClose: () => void }) {
  const { t } = useT();
  return (
    <div className="-me-1 -mt-1 mb-1.5 flex shrink-0 items-center">
      <span aria-hidden className={`ms-0.5 h-2 w-2 shrink-0 rounded-full ${working ? "bg-[var(--m-accent)] motion-safe:animate-pulse" : "bg-[var(--m-success)]"}`} />
      <span className="ms-2 min-w-0 flex-1 truncate font-semibold">{label}</span>
      <IconButton icon="gear-six" label={t("companion.box.settings")} onClick={onSettings} />
      <IconButton icon="x" label={t("companion.box.close")} onClick={onClose} />
    </div>
  );
}

/** Something that needs the user: what, a line about it, and the button for it. */
export function BoxCard({ icon, title, detail, action }: { icon?: IconName; title: string; detail?: string; action?: ReactNode }) {
  return (
    <div className="flex items-center gap-2.5 rounded-xl bg-[var(--m-surface-2)] p-3">
      {icon && <Icon name={icon} className="text-[var(--m-accent)]" />}
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium" title={title}>{title}</p>
        {detail && <p className="truncate text-ui text-[var(--m-text-muted)]" title={detail}>{detail}</p>}
      </div>
      {action}
    </div>
  );
}
