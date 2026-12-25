"use client";

import { useT } from "@/lib/i18n";

/** Says the agent is waiting for an answer when its conversation isn't on screen. */
export function ApprovalBar({ action, onReview }: { action: string; onReview: () => void }) {
  const { t } = useT();
  return (
    <div className="flex shrink-0 items-center gap-3 border-b border-[var(--m-accent)]/40 bg-[var(--m-accent-soft)] px-4 py-1.5 text-[12px] text-[var(--m-text)]">
      <span className="min-w-0 flex-1 truncate" title={action}>{t("approval.barText", { action })}</span>
      <button
        type="button"
        onClick={onReview}
        className="shrink-0 rounded-md bg-[var(--m-accent)] px-2.5 py-1 text-[12px] font-medium text-[var(--m-bg)] hover:opacity-90"
      >
        {t("approval.review")}
      </button>
    </div>
  );
}
