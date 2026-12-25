"use client";

import { useT } from "@/lib/i18n";

/** Floats over the end of a conversation scrolled up from its newest message. */
export function JumpToLatest({ show, onClick }: { show: boolean; onClick: () => void }) {
  const { t } = useT();
  if (!show) return null;
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-3 z-30 flex justify-center">
      <button
        type="button"
        onClick={onClick}
        className="pointer-events-auto flex items-center gap-1.5 rounded-full border border-[var(--m-border)] bg-[var(--m-surface-2)] px-3 py-1.5 text-[12px] text-[var(--m-text)] shadow-lg transition-colors hover:bg-[var(--m-surface-3)]"
      >
        <svg className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth={2.2} viewBox="0 0 24 24" aria-hidden>
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 5v14m0 0 6-6m-6 6-6-6" />
        </svg>
        {t("chat.jumpToLatest")}
      </button>
    </div>
  );
}
