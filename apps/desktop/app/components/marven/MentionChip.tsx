"use client";

import type { Mention } from "@/types";
import { useT } from "@/lib/i18n";
import { isolate, marked } from "./browser/isolate";
import { Icon, type IconName } from "./Icons";

interface MentionChipProps {
  mention: Mention;
  onRemove: () => void;
}

function valueOf(m: Mention): string {
  switch (m.kind) {
    case "file":
    case "folder": return m.path;
    case "codebase": return m.query;
    // Trim protocol for readability.
    case "web": return m.url.replace(/^https?:\/\//, "");
  }
}

const ICONS: Record<Mention["kind"], IconName> = { file: "file-text", folder: "folder", codebase: "magnifying-glass", web: "globe" };

export function MentionChip({ mention, onRemove }: MentionChipProps) {
  const { t } = useT();
  const value = valueOf(mention);
  const label = `panels.mention.${mention.kind}` as const;
  return (
    <span
      title={t(label, { value })}
      className="inline-flex h-7 min-w-0 max-w-[320px] items-center gap-1.5 rounded-md bg-[var(--m-surface-3)] ps-2 text-ui text-[var(--m-text)]"
    >
      <Icon name={ICONS[mention.kind]} className="h-3.5 w-3.5 text-[var(--m-text-muted)]" />
      <span className="truncate">{isolate(t(label, marked({ value })), { value })}</span>
      <button
        type="button"
        onClick={onRemove}
        aria-label={t("panels.mention.remove")}
        title={t("panels.mention.remove")}
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--m-text-muted)] transition-colors hover:text-[var(--m-text)]"
      >
        <Icon name="x" className="h-3 w-3" />
      </button>
    </span>
  );
}
