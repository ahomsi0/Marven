"use client";

import { useT } from "@/lib/i18n";
import { Icon } from "./Icons";

/** Floats over the end of a conversation scrolled up from its newest message. */
export function JumpToLatest({ show, onClick }: { show: boolean; onClick: () => void }) {
  const { t } = useT();
  if (!show) return null;
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-3 z-30 flex justify-center">
      <button
        type="button"
        onClick={onClick}
        className="pop-in pointer-events-auto flex items-center gap-1.5 rounded-full border border-[var(--m-border-subtle)] bg-[var(--m-surface-2)] py-1.5 pe-3.5 ps-3 text-ui font-medium text-[var(--m-text)] shadow-lg transition-colors hover:bg-[var(--m-surface-3)]"
      >
        <Icon name="arrow-down" className="h-3.5 w-3.5 text-[var(--m-text-muted)]" />
        {t("chat.jumpToLatest")}
      </button>
    </div>
  );
}
