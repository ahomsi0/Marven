"use client";

import { useT } from "@/lib/i18n";
import { mainButton } from "./settings/styles";

/** Says the agent is waiting for an answer when its conversation isn't on screen. */
export function ApprovalBar({ action, onReview }: { action: string; onReview: () => void }) {
  const { t } = useT();
  return (
    <div className="flex shrink-0 items-center gap-2.5 border-b border-[var(--m-border-subtle)] bg-[var(--m-surface-2)] py-1.5 ps-4 pe-3 text-ui text-[var(--m-text)]">
      <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-[var(--m-warn)]" />
      <span className="min-w-0 flex-1 truncate" title={action}>{t("approval.barText", { action })}</span>
      <button
        type="button"
        onClick={onReview}
        className={mainButton}
      >
        {t("approval.review")}
      </button>
    </div>
  );
}
